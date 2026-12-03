package lk.gigzlk.operations.scheduling;

import java.time.Duration;
import java.time.Instant;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

@Configuration(proxyBeanMethods = false)
@EnableScheduling
@ConditionalOnProperty(name = "operations.reminders.materialization.enabled", havingValue = "true")
class ScheduleReminderMaterializationJob {

    private final ScheduleReminderService reminders;
    private final Duration lookAhead;

    ScheduleReminderMaterializationJob(
            ScheduleReminderService reminders,
            @Value("${operations.reminders.materialization.look-ahead:PT15M}") String configuredLookAhead
    ) {
        this.reminders = reminders;
        lookAhead = Duration.parse(configuredLookAhead);
        if (lookAhead.isNegative() || lookAhead.compareTo(Duration.ofDays(7)) > 0) {
            throw new IllegalArgumentException("Reminder materialization look-ahead must be between zero and 7 days");
        }
    }

    @Scheduled(fixedDelayString = "${operations.reminders.materialization.delay:PT30S}")
    void materializeUpcoming() {
        reminders.materializeUpcoming(Instant.now(), lookAhead);
    }
}