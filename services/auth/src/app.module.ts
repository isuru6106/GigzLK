import { localAuthProviders } from './phase3/app-local-host';
import { Module } from '@nestjs/common';
import { RecoveryRuntimeController } from './recovery-runtime/recovery-runtime.controller';
import { RecoveryRuntimeService } from './recovery-runtime/recovery-runtime.service';
import { RecoveryRuntimeConfig } from './recovery-runtime/recovery-config';
import {
  RecoveryGrantStore,
  RecoveryRestoreAuthority,
} from './recovery-runtime/recovery-store';
import { AppController } from './app.controller';
import { CredentialsService } from './credentials/credentials.service';
import { DatabaseService } from './database.service';
import { EmailVerificationController } from './email-verification/email-verification.controller';
import { EmailVerificationService } from './email-verification/email-verification.service';
import { RegistrationController } from './registration/registration.controller';
import { RegistrationService } from './registration/registration.service';
import { AssertionAdmissionService } from './service-auth/assertion-admission.service';
import { AssertionKeysService } from './service-auth/assertion-keys.service';
import { AssertionReplayService } from './service-auth/assertion-replay.service';
import { InternalAuthHttpService } from './service-auth/internal-auth-http.service';
import { MarketplaceSessionService } from './sessions/marketplace-session.service';
import { AccessSigningKeyService } from './access-tokens/access-signing-key.service';
import { AccessJwksController } from './access-tokens/access-jwks.controller';

import { MarketplaceSessionCheckController } from './sessions/marketplace-session-check.controller';
import { MarketplaceSessionStateService } from './sessions/marketplace-session-state.service';

@Module({
  imports: [],
  controllers: [
    RecoveryRuntimeController,
    AppController,
    RegistrationController,
    EmailVerificationController,
    AccessJwksController,
    MarketplaceSessionCheckController,
  ],

  providers: [
    ...localAuthProviders(),
    RecoveryRuntimeService,
    RecoveryRuntimeConfig,
    RecoveryGrantStore,
    RecoveryRestoreAuthority,
    AccessSigningKeyService,
    CredentialsService,
    InternalAuthHttpService,
    DatabaseService,
    RegistrationService,
    EmailVerificationService,
    AssertionAdmissionService,
    AssertionReplayService,
    AssertionKeysService,
    MarketplaceSessionService,
    MarketplaceSessionStateService,
  ],
})
export class AppModule {}
