import 'server-only';
type Handler=(request:Request,path:string[])=>Promise<Response>;
const protectedKeys=new Set(['sort','minPay','maxPay','category','location','shiftType']);
// Query selection is not authority. The protected handler must independently
// validate current custody/session/action/disclosure and must never fall back.
export function createMarketplaceDispatch(anonymous:Handler|undefined,authenticated:Handler):Handler{
 return (request,path)=>{
  if(request.method==='GET'&&path[0]==='jobs'&&path.length===1){
   const query=new URL(request.url).searchParams;
   if([...query.keys()].some(k=>protectedKeys.has(k))){
    if(!query.has('sort'))return Promise.resolve(Response.json({code:'INVALID_REQUEST'},{status:400,headers:{'Cache-Control':'no-store'}}));
    return authenticated(request,path);
   }
  }
  if(anonymous&&request.method==='GET'&&path[0]==='jobs'&&path.length<=2)return anonymous(request,path);
  return authenticated(request,path);
 };
}
