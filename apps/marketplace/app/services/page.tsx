import { ServiceWorkspace } from '../../components/live-services';
export default function Services() { return <div className="stack"><div className="page-head"><h1>Your service workspace</h1><p>Requests use server-owned credentials through the BFF. Unavailable authority stays unavailable.</p></div><ServiceWorkspace /></div>; }
