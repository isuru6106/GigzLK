# GigZLK Notification

For Docker builds, explicit Prisma migrations and local container verification,
see the [Member 3 container guide](../../docs/deployment/member3-service-containers.md).
The non-root image starts HTTP liveness with the internal API and worker disabled.
A healthy container does not prove email delivery or database readiness.

<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).

## Durable inbox — isolated foundation

The [NOT-07 foundation](../../docs/architecture/notification-inbox-foundation-v1.md)
adds durable deduplication/held work and conflict quarantine. Its separate module
is not imported into normal startup; the default event profile denies. No Kafka
subscription, approved business mapping, recipient resolution or delivery is enabled.

After build/client generation and migrations against a disposable loopback
`gigzlk_notification_test` database, verify with:

```sh
node --experimental-vm-modules node_modules/jest/bin/jest.js --config test/jest-e2e.json --runInBand --testRegex 'notification-inbox\.integration-spec\.ts$'
node test/notification-inbox-process-smoke.cjs
```

Tests retain append-only inbox history in their disposable database. The process
smoke deliberately exits a child after commit and checks duplicate recovery on
restart. The acknowledgement port is not a live Kafka offset implementation, and
durable acceptance is not exactly-once external delivery. All work stays held.

## Recipient inbox transport

The [deferred transport contract](../../docs/api/member3-deferred-transports-v1.md)
defines recipient read/mark-read and independently authorized event intake. This
PostgreSQL inbox is distinct from verification delivery status and NOT-07 event
acceptance. Runtime admission/recipient profiles deny by default. No public event
submission, contacts, email content or accepted Kafka mapping is introduced.

## Phase 2 reviewed non-production runtime boundary

See [the partial Member 3 composition and contract matrix](../../docs/deployment/member3-phase2-runtime-wiring-v1.md).
The default profile is disabled. Selecting a reviewed non-production profile
does not install missing action/resource authority or start a consumer/worker.
Production and unreviewed integration paths remain denied.

## Slice 4 consumer compatibility (partial, not activated)

See [candidate wire clients, exact model gaps and remaining grants](../../docs/deployment/member3-slice4-consumer-wiring-v1.md).
Merged #323 is a candidate transport, not cross-member ratification. Existing
runtime authority, dispatch and production gates remain denying. No replacement
handoff permission, financial authority or private Review disclosure is inferred.

## Remaining backend foundations (isolated)

Explicit opt-in SMTP delivery is now available through the verification port, with strict TLS/config validation, no silent simulation fallback and loopback-only transport tests. Normal worker/consumer defaults remain disabled; business lifecycle event and recipient grants are still unratified.

See [scope, proposed transports, policy gaps and evidence](../../docs/api/member3-remaining-backend-foundations-v1.md).

## Password-reset delivery readiness

An isolated reset-specific internal endpoint/template now reuses encrypted delivery
custody, caller-scoped recovery, cancellation and uncertain-outcome handling. Apply
the additive20261218220000_password_reset_delivery migration; do not edit earlier
migrations. Native service authentication remains default-denying.
See the [exact reset contract](../../docs/api/notification-password-reset-v1.md) and
[separate Mailpit development runner](../../docs/deployment/notification-worker-local.md).
The runner accepts synthetic recipients only and never relaxes normal SMTP TLS,
credential or HTTPS email-link requirements. It is not started by the application.
