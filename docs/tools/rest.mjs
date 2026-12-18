import fs from 'fs'; import * as yaml from 'js-yaml'; import {lintFromString,createConfig} from '@redocly/openapi-core';
const fsm=JSON.parse(fs.readFileSync('.build/fsm.json'));
const R=n=>({$ref:`#/components/schemas/${n}`}), S='string'; const P={},rest=[];
const ty=t=>{ if(t.endsWith('[]'))return{type:'array',items:ty(t.slice(0,-2))}; if(/^[A-Z]/.test(t))return R(t);
 return {str:{type:S},id:{type:S,format:'uuid'},dt:{type:S,format:'date-time'},date:{type:S,format:'date'},dec:{type:S,pattern:'^-?\\d+(\\.\\d+)?$'},int:{type:'integer'},bool:{type:'boolean'},url:{type:S,format:'uri'},obj:{type:'object',additionalProperties:true}}[t]};
const obj=s=>{const o={type:'object',required:[],properties:{}};for(const f of s.split(' ')){const [k,t]=f.split(':');const req=k.endsWith('!');const n=k.replace('!','');if(req)o.required.push(n);o.properties[n]=ty(t)} if(!o.required.length)delete o.required;return o};
const st=m=>({type:S,enum:fsm[m].states});
const C={
 Money:{type:'object',required:['amount','currency'],description:'Amount in minor units, such as cents.',properties:{amount:{type:S,pattern:'^-?\\d+$'},currency:{type:S,minLength:3,maxLength:3}}},
 Address:obj('line1!:str line2:str city!:str region!:str postal_code!:str country!:str'),
 Problem:obj('type!:str title!:str status!:int detail:str code!:str errors:FieldError[]'),FieldError:obj('field!:str reason:str message!:str'),
 Line:obj('id:id catalog_item_id:id description!:str quantity!:dec unit_price!:Money discount:Money'),
 LineInput:obj('catalog_item_id:id description:str quantity!:dec unit_price:Money discount:Money'),
 Contact:obj('kind!:str value!:str is_primary:bool'),
 Customer:obj('id!:id version!:int kind!:str display_name!:str contacts!:Contact[] addresses!:Address[] custom:obj created_at!:dt'),
 CustomerInput:obj('kind!:str display_name!:str contacts:Contact[] addresses:Address[] custom:obj'),
 Lead:obj('id!:id version!:int status!:LeadStatus customer_id:id contact_name:str contact_phone:str contact_email:str need:str estimated_value:Money created_at!:dt'),
 LeadInput:obj('source_id!:id customer_id:id contact_name:str contact_phone:str contact_email:str need:str estimated_value:Money'),
 CatalogItem:obj('id!:id kind!:str sku:str name!:str unit!:str duration_minutes:int base_price:Money'),
 Quote:obj('id!:id version!:int number!:str status!:QuoteStatus customer_id!:id lines!:Line[] total!:Money valid_until!:date'),
 QuoteInput:obj('customer_id!:id lead_id:id lines!:LineInput[] valid_until!:date'),
 Order:obj('id!:id version!:int number!:str status!:OrderStatus customer_id!:id location_id!:id lines!:Line[] total!:Money balance!:Money created_at!:dt'),
 OrderInput:obj('customer_id!:id location_id!:id lead_id:id lines!:LineInput[]'),
 Slot:obj('starts_at!:dt ends_at!:dt employee_ids!:id[]'),
 Appointment:obj('id!:id version!:int status!:AppointmentStatus order_id:id starts_at!:dt ends_at!:dt employee_ids!:id[]'),
 AppointmentInput:obj('order_id:id location_id!:id starts_at!:dt ends_at!:dt employee_ids:id[]'),
 Reschedule:obj('starts_at!:dt ends_at!:dt'),
 Invoice:obj('id!:id version!:int number:str status!:InvoiceStatus customer_id!:id order_id:id lines!:Line[] total!:Money balance!:Money due_at:dt'),
 InvoiceInput:obj('customer_id!:id order_id:id kind!:str lines!:LineInput[] due_at:dt'),
 Payment:obj('id!:id status!:PaymentStatus method!:str amount!:Money customer_id!:id created_at!:dt'),
 OfflinePayment:obj('customer_id!:id invoice_id!:id method!:str amount!:Money'),
 StockLevel:obj('warehouse_id!:id item_id!:id on_hand!:dec reserved!:dec'),
 Reason:obj('reason!:str'),
 Event:obj('id!:id type!:str tenant_id!:id occurred_at!:dt entity!:EntityRef data!:obj'),EntityRef:obj('type!:str id!:id'),
 Accepted:obj('received!:bool'),
 WidgetSession:obj('session_token!:str conversation_id:id greeting!:str stream_url!:url'),WidgetStart:obj('public_key!:str resume_token:str'),
 WidgetMessage:obj('id!:id author!:str body!:str created_at!:dt'),WidgetMessageInput:obj('body!:str'),
 Credentials:obj('email!:str password!:str'),SignUp:obj('email!:str password!:str full_name!:str terms_version!:str invitation_token:str'),CustomerSignUp:obj('email!:str display_name!:str phone:str password:str terms_version!:str'),Token:obj('token!:str'),VerifyEmail:obj('token!:str password:str'),PasskeyAnswer:obj('challenge!:str response!:obj'),PasskeyChallenge:obj('challenge!:str options!:obj'),Confirm:obj('password:str code:str passkey:PasskeyAnswer'),EmailOnly:obj('email!:str'),Code:obj('challenge!:str code!:str'),Reset:obj('token!:str password!:str'),SignIn:{type:'object',required:['status'],properties:{status:{type:S,enum:['signed_in','mfa_required','mfa_setup_required','email_unverified']},challenge:{type:S}}},
 Application:obj('full_name!:str email!:str phone:str resume_upload_id:id answers:obj'),
 ScimUser:obj('schemas!:str[] id:str userName!:str active!:bool name:obj emails:obj[]'),
 LeadStatus:st('lead'),QuoteStatus:st('quote'),OrderStatus:st('sales_order'),AppointmentStatus:st('appointment'),InvoiceStatus:st('invoice'),PaymentStatus:st('payment'),
};
const page=n=>{C[n+'Page']={type:'object',required:['data','has_more'],properties:{data:{type:'array',items:R(n)},next_cursor:{type:S},has_more:{type:'boolean'}}};return n+'Page'};
const json=(n,d)=>({description:d,content:{'application/json':{schema:R(n)}}});
function op(unit,m,path,id,sum,{tag,body,ret,code='200',perm,sec,list,form}={}){
 const params=[...path.matchAll(/\{(\w+)\}/g)].map(x=>({name:x[1],in:'path',required:true,schema:{type:S}}));
 if(list)params.push({$ref:'#/components/parameters/Cursor'},{$ref:'#/components/parameters/Limit'});
 const pub=path.startsWith('/v1'); if(pub&&m!=='get')params.push({$ref:'#/components/parameters/IdempotencyKey'});
 if(list&&typeof list==='string')for(const q of list.split(' '))params.push({name:q,in:'query',schema:{type:S}});
 const o={operationId:id,summary:sum,tags:[tag],'x-unit':unit};
 if(perm)o['x-permission']=perm; if(params.length)o.parameters=params;
 if(body)o.requestBody={required:true,content:{[form||'application/json']:{schema:R(body)}}};
 o.responses={[code]:ret?json(list?page(ret):ret,'Success'):{description:code==='302'?'Redirect':'Success'},'4XX':{$ref:'#/components/responses/Problem'}};
 o.security=sec?(sec==='none'?[]:[{[sec]:[]}]):[{apiKey:[]}];
 (P[path]??={})[m]=o; rest.push({unit,m:m.toUpperCase(),path,sum});
}
// auth
const A={tag:'Sign-in',sec:'none'};
op('1.4','post','/auth/sign-in','signIn','Sign in with a password',{...A,body:'Credentials',ret:'SignIn'});
op('3.9','post','/auth/mfa','confirmMfa','Confirm the second factor',{...A,body:'Code',ret:'SignIn'});
op('3.9','get','/auth/oauth/{provider}','startOauth','Start Google or Microsoft sign-in',{...A,code:'302'});
op('3.9','get','/auth/oauth/{provider}/callback','finishOauth','Finish Google or Microsoft sign-in',{...A,code:'302'});
op('1.4','post','/auth/sign-up','signUp','Create a staff login',{...A,body:'SignUp',ret:'SignIn',code:'201'});
op('2.7','post','/auth/magic-link','sendMagicLink','Email a one-time sign-in link to a customer',{...A,body:'EmailOnly',ret:'Accepted',code:'202'});
op('1.4','post','/auth/password/forgot','forgotPassword','Email a reset link',{...A,body:'EmailOnly',ret:'Accepted',code:'202'});
op('1.4','post','/auth/password/reset','resetPassword','Set a new password',{...A,body:'Reset',ret:'SignIn'});
op('2.7','post','/auth/customer/sign-up','customerSignUp','Create a customer login on the company hostname',{...A,body:'CustomerSignUp',ret:'SignIn',code:'201'});
op('2.7','post','/auth/magic-link/confirm','confirmMagicLink','Sign in with the token from the email',{...A,body:'Token',ret:'SignIn'});
op('1.4','post','/auth/verify-email','verifyEmail','Confirm an email address with the token from the email',{...A,body:'VerifyEmail',ret:'SignIn'});
op('1.4','post','/auth/verify-email/resend','resendVerification','Send the verification email again',{...A,body:'EmailOnly',ret:'Accepted',code:'202'});
op('3.9','post','/auth/passkey/options','passkeyOptions','Start passkey sign-in',{...A,ret:'PasskeyChallenge'});
op('3.9','post','/auth/passkey/sign-in','passkeySignIn','Finish passkey sign-in',{...A,body:'PasskeyAnswer',ret:'SignIn'});
op('3.9','post','/auth/confirm','confirmIdentity','Confirm identity again before a sensitive action',{tag:'Sign-in',sec:'session',body:'Confirm',ret:'SignIn'});
op('1.4','post','/auth/sign-out','signOut','End the session',{tag:'Sign-in',sec:'session',code:'204'});
// hooks
const H={tag:'Provider webhooks',sec:'providerSignature',body:'ProviderPayload',ret:'Accepted'}; C.ProviderPayload={type:'object',additionalProperties:true,description:"Body defined by the provider."};
op('2.6','post','/hooks/stripe/{connectionId}','stripeHook','Stripe payment, refund and dispute events',H);
op('2.8','post','/hooks/twilio/sms','smsHook','Incoming SMS and delivery status',{...H,form:'application/x-www-form-urlencoded'});
op('3.3','post','/hooks/{provider}/{connectionId}','integrationHook','Changes in a connected system',H);
op('3.1','post','/hooks/workflow/{workflowKey}','workflowHook','Start a workflow from another system',H);
op('3.5','post','/hooks/billing','billingHook','Platform subscription events from Stripe Billing',H);
op('4.6','post','/hooks/twilio/voice','voiceHook','Incoming call; returns call instructions',{...H,form:'application/x-www-form-urlencoded'});
op('4.7','post','/hooks/meta','metaHook','Facebook messages',H);
op('6.7','post','/hooks/shopify/{connectionId}','shopifyHook','Shopify orders, products and stock',H);
op('3.3','get','/oauth/{provider}/callback','integrationCallback','Finish connecting an external system',{tag:'Provider webhooks',sec:'session',code:'302'});
// widget
const W={tag:'Chat widget'};
op('1.13','post','/widget/sessions','startWidget','Start or resume a visitor session',{...W,sec:'none',body:'WidgetStart',ret:'WidgetSession',code:'201'});
op('1.13','get','/widget/messages','listWidgetMessages','Messages of the visitor conversation',{...W,sec:'widgetSession',ret:'WidgetMessage',list:true});
op('1.13','post','/widget/messages','sendWidgetMessage','Send a visitor message',{...W,sec:'widgetSession',body:'WidgetMessageInput',ret:'WidgetMessage',code:'201'});
// public
const V=(m,p,id,s,o)=>op('3.4',m,'/v1'+p,id,s,o);
const res=(tag,path,N,perm,inp,filters)=>{V('get',`/${path}`,`list${N}s`,`List ${tag.toLowerCase()}`,{tag,ret:N,list:filters||true,perm:perm+'.read'});V('get',`/${path}/{id}`,`get${N}`,`Get one of the ${tag.toLowerCase()}`,{tag,ret:N,perm:perm+'.read'});if(inp)V('post',`/${path}`,`create${N}`,`Create in ${tag.toLowerCase()}`,{tag,body:inp,ret:N,code:'201',perm:perm+'.manage'})};
const act=(tag,path,N,verb,sum,perm,body)=>V('post',`/${path}/{id}/${verb}`,verb.replace(/-(\w)/g,(_,c)=>c.toUpperCase())+N,sum,{tag,body,ret:N,perm});
res('Customers','customers','Customer','customer','CustomerInput','search updated_since'); V('patch','/customers/{id}','updateCustomer','Change a customer',{tag:'Customers',body:'CustomerInput',ret:'Customer',perm:'customer.manage'});
res('Leads','leads','Lead','lead','LeadInput','status updated_since'); act('Leads','leads','Lead','qualify','Qualify a lead','lead.manage'); act('Leads','leads','Lead','lose','Mark a lead as lost','lead.manage','Reason');
res('Catalog','catalog-items','CatalogItem','catalog',null,'search kind');
res('Quotes','quotes','Quote','quote','QuoteInput','status customer_id'); act('Quotes','quotes','Quote','submit','Submit for sending or approval','quote.manage'); act('Quotes','quotes','Quote','withdraw','Withdraw a quote','quote.manage','Reason');
res('Orders','orders','Order','order','OrderInput','status customer_id updated_since'); act('Orders','orders','Order','confirm','Confirm an order','order.manage'); act('Orders','orders','Order','cancel','Cancel an order','order.cancel','Reason');
V('get','/slots','listSlots','Find free slots',{tag:'Schedule',ret:'Slot',list:'catalog_item_id location_id from to',perm:'schedule.read'});
res('Schedule','appointments','Appointment','schedule','AppointmentInput','from to employee_id'); act('Schedule','appointments','Appointment','reschedule','Move an appointment','schedule.manage','Reschedule'); act('Schedule','appointments','Appointment','cancel','Cancel an appointment','schedule.manage','Reason');
res('Invoices','invoices','Invoice','invoice','InvoiceInput','status customer_id'); act('Invoices','invoices','Invoice','issue','Issue an invoice','invoice.issue');
res('Payments','payments','Payment','payment',null,'status customer_id'); V('post','/payments/offline','recordPayment','Record cash or a check',{tag:'Payments',body:'OfflinePayment',ret:'Payment',code:'201',perm:'payment.collect'});
V('get','/events','listEvents','Events of the last 30 days, for catching up after an outage',{tag:'Events',ret:'Event',list:'type since',perm:'api.manage'});
op('6.1','get','/v1/stock-levels','listStockLevels','List stock levels',{tag:'Stock',ret:'StockLevel',list:'warehouse_id item_id',perm:'stock.read'});
op('7.7','post','/apply/{vacancyId}','applyForVacancy','Send a job application',{tag:'Hiring',sec:'none',body:'Application',ret:'Accepted',code:'202'});
op('7.1','get','/unsubscribe/{token}','showUnsubscribe','Page to stop marketing messages',{tag:'Marketing',sec:'none'}); op('7.1','post','/unsubscribe/{token}','unsubscribe','One-click unsubscribe from a mail program',{tag:'Marketing',sec:'none',ret:'Accepted'});
for(const [m,p,id,s,b] of [['get','/scim/v2/Users','listScimUsers','List members'],['post','/scim/v2/Users','createScimUser','Add a member','ScimUser'],['patch','/scim/v2/Users/{id}','updateScimUser','Change or deactivate a member','ScimUser'],['delete','/scim/v2/Users/{id}','deleteScimUser','Remove a member']])op('8.2',m,p,id,s,{tag:'Directory sync',sec:'scimToken',body:b,ret:m==='delete'?undefined:'ScimUser',code:m==='delete'?'204':m==='post'?'201':'200'});
op('8.2','get','/auth/sso/{tenantSlug}','startSso','Start corporate sign-in',{...A,code:'302'}); op('8.2','post','/auth/sso/{tenantSlug}/callback','finishSso','Finish corporate sign-in',{...A,code:'302'});
const TD={'Sign-in':'Sign-in for staff and customers.','Provider webhooks':'Calls from external systems.','Chat widget':'Visitor side of the website chat.',Customers:'People and companies served by the tenant.',Leads:'Possible sales.',Catalog:'Services, products and materials.',Quotes:'Priced offers.',Orders:'Agreed work and sales.',Schedule:'Slots and appointments.',Invoices:'Requests for payment.',Payments:'Money received.',Events:'History of domain events.',Stock:'Balances by warehouse.',Hiring:'Public job applications.',Marketing:'Unsubscribe links.','Directory sync':'SCIM 2.0 for corporate directories.'}; const tags=[...new Set(Object.values(P).flatMap(x=>Object.values(x).flatMap(o=>o.tags)))];
const doc={openapi:'3.1.0',info:{title:'ProRab AI Agent REST API',version:'1.0.0',description:'Public API under /v1, sign-in, chat widget and incoming webhooks. Conventions are described in README.md. x-unit names the milestone unit that delivers an operation.',license:{name:'Proprietary',identifier:'LicenseRef-Proprietary'}},servers:[{url:'https://api.platform.example',description:'Placeholder host. Sign-in, portal and widget calls use the hostnames listed in README.md.'}],tags:tags.map(name=>({name,description:TD[name]})),paths:P,
 components:{securitySchemes:{apiKey:{type:'http',scheme:'bearer',description:'API key of one tenant.'},session:{type:'apiKey',in:'cookie',name:'__Host-session'},widgetSession:{type:'http',scheme:'bearer',description:'Token from POST /widget/sessions.'},scimToken:{type:'http',scheme:'bearer'},providerSignature:{type:'apiKey',in:'header',name:'X-Provider-Signature',description:'Stands for the signature header of each provider.'}},
 parameters:{Cursor:{name:'cursor',in:'query',schema:{type:S}},Limit:{name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:100,default:50}},IdempotencyKey:{name:'Idempotency-Key',in:'header',required:true,schema:{type:S,format:'uuid'}}},
 responses:{Problem:{description:'Error',content:{'application/problem+json':{schema:R('Problem')}}}},schemas:C}};
const y=yaml.dump(doc,{lineWidth:-1,noRefs:true}); fs.writeFileSync('../api/openapi.yaml',y);
const pr=await lintFromString({source:y,config:await createConfig({extends:['recommended'],rules:{'operation-4xx-response':'off','operation-2xx-response':'off'}})});
const g={};pr.forEach(p=>{const k=p.severity+' '+p.ruleId+': '+p.message.slice(0,140);g[k]=(g[k]||0)+1});console.log(g,'ops',rest.length);
fs.writeFileSync('.build/rest.json',JSON.stringify(rest));

if(pr.length)process.exit(1);
