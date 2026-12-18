import { accountHandler } from '../../../../../../server/auth/account-runtime';
export const POST=(request:Request)=>accountHandler(request,'REQUEST_PASSWORD_RESET');
