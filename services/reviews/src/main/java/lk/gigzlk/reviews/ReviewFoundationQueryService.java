package lk.gigzlk.reviews;

import java.time.Instant;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;

/** Internal technical metadata boundary, not a review listing/publication API. */
@Service
public class ReviewFoundationQueryService {
    private final ReviewAuthorization authorization;
    private final ReviewFoundationRepository repository;

    public ReviewFoundationQueryService(ReviewAuthorization authorization, ReviewFoundationRepository repository) {
        this.authorization = authorization;
        this.repository = repository;
    }

    public Optional<Metadata> read(UUID id) {
        Objects.requireNonNull(id, "Record id required");
        authorization.requireRead(id);
        var result = repository.findById(id).map(row -> new Metadata(row.id(), row.createdAt(), row.version()));
        authorization.requireDisclosure(id); // Includes absent results; no existence bypass.
        return result;
    }

    public record Metadata(UUID id, Instant createdAt, long version) {}
}
