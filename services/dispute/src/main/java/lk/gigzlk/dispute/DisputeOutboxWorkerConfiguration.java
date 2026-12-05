package lk.gigzlk.dispute;

import io.micrometer.core.instrument.MeterRegistry;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

@Configuration(proxyBeanMethods = false)
@Profile("persistence")
class DisputeOutboxWorkerConfiguration {
    @Bean
    DisputeOutboxWorker disputeOutboxWorker(
            DisputeOutboxPublicationRepository publications,
            ObjectProvider<DisputeOutboxTransport> transport,
            MeterRegistry meters) {
        return new DisputeOutboxWorker(
            publications,
            transport.getIfAvailable(() -> event -> DisputeOutboxTransport.DeliveryOutcome.UNAVAILABLE),
            meters
        );
    }
}
