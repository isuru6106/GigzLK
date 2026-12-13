# GigZLK Payment

For Docker builds, explicit Prisma migrations and local container verification,
see the [Member 3 container guide](../../docs/deployment/member3-service-containers.md).
The image runs node dist/src/main.js as a non-root user. Live session,
assignment and completion authority remain unavailable; packaging enables no
financial action or provider transfer.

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

## Independently owned holds — isolated foundation

`PaymentHoldService` is an internal application boundary with a default-denying
authority adapter, not a live Dispute API. See the
[design and implementation supplement](../../docs/architecture/payment-hold-recovery-design-v1.md).
No new hold routes, service grants, external dispatch or refunds are enabled.

After generating the client, building and applying migrations to a **disposable**
loopback `gigzlk_payment_test` database, run:

```sh
node --experimental-vm-modules node_modules/jest/bin/jest.js --config test/jest-e2e.json --runInBand --testRegex 'payment-hold\.integration-spec\.ts$'
node test/payment-hold-migration-smoke.cjs
```

These tests retain append-only fixture history in that disposable database;
discard only test-owned resources afterward. The migration smoke uses and removes
its own unique schema and verifies existing true/false legacy holds unchanged.
Do not run this against shared business data or roll back to boolean-only writers
after owned holds exist. Coordinated cutover and live authority acceptance remain pending.

## PayHere Checkout and server-to-server notifications

The [PayHere collection contract](PAYHERE.md) replaces the executable historical
provider adapter. Explicit non-production sandbox configuration and independent
collection/callback registration are required; credentials/profile alone deny.
The native callback uses form-urlencoded signed notifications. Browser return and
cancel URLs never establish funding. Receipts, balanced sandbox journals and local
events commit atomically; live Payment funding, settlement, release and payouts
remain separate and denied. Existing historical provider reservations remain retained.

## Completion-bound approvals, refunds and withdrawals

See [the exact completion and money-movement contract](COMPLETION-AND-MOVEMENTS.md) for persistence, internal schemas, accounting, recovery and explicit live-activation gates. All new authority/provider ports remain default-denying.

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

Read-only party-scoped financial history and stable internal release statements use committed historical amounts. They do not issue tax invoices or claim customer collection, merchant settlement or bank payout. New financial admission remains default-denying.

See [scope, proposed transports, policy gaps and evidence](../../docs/api/member3-remaining-backend-foundations-v1.md).
