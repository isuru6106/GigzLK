import { ServiceWorkspace } from '../../components/live-services';
import { DomainServices } from '../../components/domain-services';
import { RealtimeChat } from '../../components/realtime-chat';
import { DomainActions } from '../../components/domain-actions';
export default function Services() { return <div className="stack"><div className="page-head"><h1>Your service workspace</h1><p>Requests use server-owned credentials through the BFF. Unavailable authority stays unavailable.</p></div><ServiceWorkspace /><DomainServices /><DomainActions /><RealtimeChat /></div>; }
