import { FeatureNavigation } from "../../components/feature-reads";
import { ChatCacheProvider } from "../../components/chat-cache";
import { ServiceWorkspace } from "../../components/live-services";
import { DomainServices } from "../../components/domain-services";
import { RealtimeChat } from "../../components/realtime-chat";
import { DomainActions } from "../../components/domain-actions";
import { ProtectedJobSearch } from "../../components/protected-job-search";
export default function Services() {
  return (
    <ChatCacheProvider>
      <div className="stack">
        <div className="page-head">
          <h1>Your service workspace</h1>
          <p>
            Requests use server-owned credentials through the BFF. Unavailable
            authority stays unavailable.
          </p>
        </div>
        <FeatureNavigation />
        <ProtectedJobSearch />
        <ServiceWorkspace />
        <DomainServices />
        <DomainActions />
        <RealtimeChat />
      </div>
    </ChatCacheProvider>
  );
}
