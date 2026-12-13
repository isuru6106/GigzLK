// Candidate #323 wire plumbing only. Not installed by a module or startup.
// Registrations, delegation and consumer policy are NOT ratified on this baseline.
export type ReadBinding = Readonly<{
  issuer: string;
  subject: string;
  audience: string;
  registrationRevision: string;
  accountId: string;
  assignmentId: string;
  contractRevision: number;
  action: 'READ_COMPLETION_EVIDENCE' | 'READ_ASSIGNMENT_MEMBERSHIP';
  method: 'GET';
  path: string;
}>;
export interface ReadPorts {
  current(binding: ReadBinding): void;
  assertion(binding: ReadBinding, signal: AbortSignal): Promise<string>;
}
export class ContractReadUnavailable extends Error {
  constructor(
    readonly classification:
      | 'CONTRACT_UNAVAILABLE'
      | 'CONTRACT_SERVICE_AUTH_UNAVAILABLE'
      | 'CONTRACT_CONTEXT_NOT_FOUND',
  ) {
    super(classification);
  }
}
export const canonicalId = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
export const canonicalRevision = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 2147483647;
export function exactKeys(
  value: unknown,
  keys: string[],
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join() === [...keys].sort().join()
  );
}
function parse(bytes: Buffer): unknown {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const value: unknown = JSON.parse(text);
  // JSON.parse accepts duplicate keys: reject them, including escaped key aliases.
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}:]/g) ?? [];
  const objects: Set<string>[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === '{') objects.push(new Set());
    if (tokens[i] === '}') objects.pop();
    if (tokens[i].startsWith('"') && tokens[i + 1] === ':') {
      const key = JSON.parse(tokens[i]) as string,
        keys = objects.at(-1);
      if (!keys || keys.has(key)) throw Error('Duplicate wire property');
      keys.add(key);
    }
  }
  return value;
}
export class CandidateContractRead {
  private readonly origin: string;
  private readonly environment: string;
  private readonly current: ReadPorts['current'];
  private readonly assertion: ReadPorts['assertion'];
  constructor(
    options: { profile: string; environment: string; origin: string },
    ports: ReadPorts,
  ) {
    const url = new URL(options.origin);
    if (
      options.profile !== 'REVIEWED_NON_PRODUCTION' ||
      !['test', 'development'].includes(options.environment) ||
      process.env.NODE_ENV === 'production' ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      url.username ||
      url.password ||
      (url.protocol !== 'https:' &&
        !(
          url.protocol === 'http:' &&
          ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
        )) ||
      typeof ports?.current !== 'function' ||
      typeof ports?.assertion !== 'function'
    )
      throw Error('Reviewed candidate read configuration required');
    this.origin = url.origin;
    this.environment = options.environment;
    this.current = ports.current.bind(ports);
    this.assertion = ports.assertion.bind(ports);
  }
  private check(binding: ReadBinding) {
    if (
      process.env.NODE_ENV === 'production' ||
      !['test', 'development'].includes(this.environment)
    )
      throw Error('Read disabled');
    const result: unknown = this.current(binding);
    if (result !== undefined) {
      if (typeof (result as { then?: unknown })?.then === 'function')
        void Promise.resolve(result).catch(() => {});
      throw Error('Synchronous current authority required');
    }
  }
  async read<T>(
    input: ReadBinding,
    validate: (value: unknown, binding: ReadBinding) => T,
  ): Promise<T> {
    const expiresAt = performance.now() + 5000;
    const binding = Object.freeze({ ...input });
    const suffix =
      binding.action === 'READ_COMPLETION_EVIDENCE'
        ? 'completion-evidence'
        : binding.action === 'READ_ASSIGNMENT_MEMBERSHIP'
          ? 'membership'
          : '';
    if (
      !exactKeys(binding, [
        'issuer',
        'subject',
        'audience',
        'registrationRevision',
        'accountId',
        'assignmentId',
        'contractRevision',
        'action',
        'method',
        'path',
      ]) ||
      !suffix ||
      !canonicalId(binding.accountId) ||
      !canonicalId(binding.assignmentId) ||
      !canonicalRevision(binding.contractRevision) ||
      ![
        binding.issuer,
        binding.subject,
        binding.audience,
        binding.registrationRevision,
      ].every((v) => typeof v === 'string' && /^[\x21-\x7e]{1,200}$/.test(v)) ||
      binding.method !== 'GET' ||
      binding.path !==
        `/internal/contracts/assignments/${binding.assignmentId}/${suffix}`
    )
      throw Error('Invalid exact read binding');
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ContractReadUnavailable('CONTRACT_UNAVAILABLE'));
      }, 5000);
    });
    const checkDeadline = () => {
      controller.signal.throwIfAborted();
      if (performance.now() >= expiresAt) {
        controller.abort();
        throw new ContractReadUnavailable('CONTRACT_UNAVAILABLE');
      }
    };
    const work = async () => {
      this.check(binding);
      checkDeadline();
      const assertion = await this.assertion(binding, controller.signal);
      controller.signal.throwIfAborted();
      if (
        typeof assertion !== 'string' ||
        assertion.length > 4096 ||
        !/^[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+$/.test(assertion)
      )
        throw Error('Invalid assertion');
      // No await between the post-signing check and fetch. The exact original
      // registration/key/delegation/resource must be checked by the captured port.
      this.check(binding);
      checkDeadline();
      const response = await fetch(this.origin + binding.path, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: {
          Authorization: 'Bearer ' + assertion,
          'X-Contract-Revision': String(binding.contractRevision),
          'Accept-Encoding': 'identity',
        },
      });
      if (response.status === 401 || response.status === 403) {
        void response.body?.cancel().catch(() => {});
        throw new ContractReadUnavailable('CONTRACT_SERVICE_AUTH_UNAVAILABLE');
      }
      if (response.status === 404) {
        void response.body?.cancel().catch(() => {});
        throw new ContractReadUnavailable('CONTRACT_CONTEXT_NOT_FOUND');
      }
      if (
        response.status !== 200 ||
        response.headers.get('cache-control') !== 'no-store' ||
        !/^application\/json(?:\s*;|$)/i.test(
          response.headers.get('content-type') ?? '',
        )
      ) {
        void response.body?.cancel().catch(() => {});
        throw Error('Unexpected Contract response');
      }
      const reader = response.body?.getReader();
      if (!reader) throw Error('Missing response');
      const chunks: Buffer[] = [];
      let size = 0;
      try {
        for (;;) {
          const next = await reader.read();
          controller.signal.throwIfAborted();
          if (next.done) break;
          size += next.value.length;
          if (size > 8192) {
            void reader.cancel().catch(() => {});
            throw Error('Response limit');
          }
          chunks.push(Buffer.from(next.value));
        }
      } finally {
        reader.releaseLock();
      }
      const result = validate(parse(Buffer.concat(chunks)), binding);
      controller.signal.throwIfAborted();
      this.check(binding);
      checkDeadline();
      return result;
    };
    try {
      return await Promise.race([work(), deadline]);
    } catch (error) {
      if (error instanceof ContractReadUnavailable) throw error;
      throw new ContractReadUnavailable('CONTRACT_UNAVAILABLE');
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
}
