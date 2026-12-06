package lk.gigzlk.reviews;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/** Internal persistence; no Spring Data REST exporter or business API. */
public interface ReviewFoundationRepository extends JpaRepository<ReviewFoundationRecord, UUID> {}
