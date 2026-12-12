package lk.gigzlk.operations;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.web.SecurityFilterChain;

@Configuration(proxyBeanMethods = false)
public class SecurityConfiguration {

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
            .authorizeHttpRequests(authorize -> authorize
                .requestMatchers(
                    HttpMethod.GET,
                    "/actuator/health/liveness",
                    "/actuator/health/readiness"
                ).permitAll()
                // Controller independently enforces request-bound admission. No
                // mutation or generic business prefix is made public here.
                .requestMatchers(HttpMethod.GET,
                    "/internal/v1/operations/assignments/*/schedules").permitAll()
                .requestMatchers(HttpMethod.POST,
                    "/internal/v1/operations/schedules/*/attendance/check-in",
                    "/internal/v1/operations/schedules/*/attendance/check-out",
                    "/internal/v1/operations/assignments/*/emergencies").permitAll()
                .anyRequest().denyAll()
            )
            .sessionManagement(session -> session
                .sessionCreationPolicy(SessionCreationPolicy.STATELESS)
            )
            .requestCache(AbstractHttpConfigurer::disable)
            // Exact stateless service-proof routes; no browser cookie authority.
            .csrf(csrf -> csrf.ignoringRequestMatchers(
                "/internal/v1/operations/schedules/*/attendance/check-in",
                "/internal/v1/operations/schedules/*/attendance/check-out",
                "/internal/v1/operations/assignments/*/emergencies"))
            .formLogin(AbstractHttpConfigurer::disable)
            .httpBasic(AbstractHttpConfigurer::disable)
            .logout(AbstractHttpConfigurer::disable);

        return http.build();
    }

    @Bean
    UserDetailsService userDetailsService() {
        return username -> {
            throw new UsernameNotFoundException(
                "Local user authentication is unavailable"
            );
        };
    }
}
