package lk.gigzlk.operations.scheduling;

import static org.junit.jupiter.api.Assertions.*;

import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;

@SpringBootTest
@ActiveProfiles("test")
class WorkerIntervalMigrationTests {
  @Autowired JdbcTemplate shared;

  @Value("${spring.datasource.url}")
  String url;

  @Value("${spring.datasource.username}")
  String username;

  @Value("${spring.datasource.password}")
  String password;

  @Test
  void migrationPreservesLegacyRowsWithoutInventingWorkersAndBlocksUnsafeWrites() {
    String schema = "ops_legacy_" + UUID.randomUUID().toString().replace("-", "");
    assertTrue(schema.matches("ops_legacy_[a-f0-9]{32}"));
    shared.execute("CREATE SCHEMA \"" + schema + "\"");
    String isolated = url.replaceAll("([?&])currentSchema=[^&]+", "$1currentSchema=" + schema);
    if (!isolated.contains("currentSchema="))
      isolated += (isolated.contains("?") ? "&" : "?") + "currentSchema=" + schema;
    var source = new DriverManagerDataSource(isolated, username, password);
    var jdbc = new JdbcTemplate(source);
    try {
      Flyway.configure()
          .dataSource(source)
          .schemas(schema)
          .defaultSchema(schema)
          .target("13")
          .load()
          .migrate();
      UUID old = UUID.randomUUID();
      jdbc.update(
          """
          INSERT INTO work_schedule(id,assignment_id,starts_at,ends_at,time_zone,status,version,created_at,updated_at)
          VALUES(?,?,'2027-01-01T10:00:00Z','2027-01-01T12:00:00Z','UTC','SCHEDULED',7,now(),now())
          """,
          old,
          UUID.randomUUID().toString());
      var before = jdbc.queryForMap("SELECT * FROM work_schedule WHERE id=?", old);
      Flyway.configure().dataSource(source).schemas(schema).defaultSchema(schema).load().migrate();
      var after = jdbc.queryForMap("SELECT * FROM work_schedule WHERE id=?", old);
      assertNull(after.remove("worker_id"));
      assertEquals(before, after);
      assertEquals(
          0L, jdbc.queryForObject("SELECT count(*) FROM worker_interval_claim", Long.class));
      assertEquals(
          0L,
          jdbc.queryForObject(
              "SELECT count(*) FROM schedule_assignment_worker_binding", Long.class));
      assertThrows(
          org.springframework.dao.DataAccessException.class,
          () ->
              jdbc.update(
                  """
                  INSERT INTO work_schedule(id,assignment_id,worker_id,starts_at,ends_at,time_zone,status,created_at,updated_at)
                  VALUES(?,?,?,'2027-01-01T12:00:00Z','2027-01-01T14:00:00Z','UTC','SCHEDULED',now(),now())
                  """,
                  UUID.randomUUID(),
                  UUID.randomUUID().toString(),
                  UUID.randomUUID()));
      assertEquals(1L, jdbc.queryForObject("SELECT count(*) FROM work_schedule", Long.class));
      // Test-only independently chosen verified binding; migration itself never fills it.
      UUID verified = UUID.randomUUID();
      jdbc.update("UPDATE work_schedule SET worker_id=? WHERE id=?", verified, old);
      assertEquals(
          1L,
          jdbc.queryForObject(
              "SELECT count(*) FROM worker_interval_claim WHERE worker_id=? AND active",
              Long.class,
              verified));
    } finally {
      shared.execute("DROP SCHEMA \"" + schema + "\" CASCADE");
    }
  }
}
