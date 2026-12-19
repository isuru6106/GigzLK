import type {Metadata} from 'next';
import {Phase3AccountFlow} from '../../components/phase3-account-flow';
export const metadata:Metadata={title:'Verify email',robots:{index:false,follow:false},referrer:'no-referrer'};
export default function VerifyEmail(){return <div className="stack"><h1>Verify your email</h1><p>Opening this page does not consume a verification token or create a session. Confirmation requires explicit submission and current server authority.</p><Phase3AccountFlow action="VERIFY_EMAIL"/></div>;}
