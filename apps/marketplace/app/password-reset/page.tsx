import type {Metadata} from 'next';
import {Phase3AccountFlow} from '../../components/phase3-account-flow';
export const metadata:Metadata={title:'Reset password',robots:{index:false,follow:false},referrer:'no-referrer'};
export default function PasswordReset(){return <div className="stack"><h1>Reset your password</h1><p>The URL token is removed on entry. No password changes occur before your explicit submission. Missing receiver or custody authority remains unavailable.</p><Phase3AccountFlow action="CONFIRM_PASSWORD_RESET"/></div>;}
