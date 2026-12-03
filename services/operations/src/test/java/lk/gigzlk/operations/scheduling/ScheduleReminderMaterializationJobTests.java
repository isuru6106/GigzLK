package lk.gigzlk.operations.scheduling;

import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;

class ScheduleReminderMaterializationJobTests {

    private final ScheduleReminderService reminders = mock(ScheduleReminderService.class);
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withBean(ScheduleReminderService.class, () -> reminders)
            .withUserConfiguration(ScheduleReminderMaterializationJob.class);

    @Test
    void jobIsDisabledByDefault() {
        context.run(application -> assertFalse(application.containsBean("scheduleReminderMaterializationJob")));
    }

    @Test
    void enabledJobUsesConfiguredLookAhead() {
        context.withPropertyValues(
                "operations.reminders.materialization.enabled=true",
                "operations.reminders.materialization.look-ahead=PT45S",
                "operations.reminders.materialization.delay=PT0.05S"
        ).run(application -> {
            assertTrue(application.containsBean("scheduleReminderMaterializationJob"));
            verify(reminders, timeout(5000).atLeastOnce()).materializeUpcoming(any(), eq(Duration.ofSeconds(45)));
        });
    }
}