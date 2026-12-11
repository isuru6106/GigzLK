package lk.gigzlk.dispute;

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
                .anyRequest().denyAll()
            )
            .sessionManagement(session -> session
                .sessionCreationPolicy(SessionCreationPolicy.STATELESS)
            )
            // Scaffold only: all mutations are denied and browser auth is absent.
            .csrf(AbstractHttpConfigurer::disable)
            .requestCache(AbstractHttpConfigurer::disable)
            .formLogin(AbstractHttpConfigurer::disable)
            .httpBasic(AbstractHttpConfigurer::disable)
            .logout(AbstractHttpConfigurer::disable)
            .exceptionHandling(exceptions -> exceptions
                .authenticationEntryPoint((request, response, exception) ->
                    { response.setHeader("Cache-Control", "no-store"); response.setStatus(403); }
                )
                .accessDeniedHandler((request, response, exception) ->
                    { response.setHeader("Cache-Control", "no-store"); response.setStatus(403); }
                )
            );

        // Configure reviewed CSRF protection before enabling cookie-authenticated mutations.
        return http.build();
    }

    @Bean
    UserDetailsService unavailableUserDetailsService() {
        // Prevent generated development credentials; Auth integration is pending.
        return username -> {
            throw new UsernameNotFoundException("Authentication unavailable");
        };
    }
}
