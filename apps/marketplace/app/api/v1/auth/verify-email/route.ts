import { accountHandler } from '../../../../../server/auth/account-runtime';
export const POST=(request:Request)=>accountHandler(request,'VERIFY_EMAIL');
