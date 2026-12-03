/** Minimal shop customer data only. No payment, tax, DOB, credit or consent fields. */
type CustomerInput=Readonly<{code:string;name:string;phone?:string|null;email?:string|null}>;
type CustomerRecord=Readonly<{code:string;name:string;phone:string|null;email:string|null}>;
type Field='code'|'name'|'phone'|'email';
export type CustomerNormalization=Readonly<{ok:true;record:CustomerRecord}>|Readonly<{ok:false;field:Field}>;

const codePattern=/^[A-Z0-9][A-Z0-9._/-]{0,39}$/;
const badName=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
const phonePattern=/^\+?[0-9 ()-]+$/;
const emailPattern=/^[A-Za-z0-9_!#$%&'*+/=?^`{|}~.-]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

export function normalizeCustomerRecord(input:CustomerInput):CustomerNormalization {
  const code=input.code.trim().toUpperCase(),name=input.name.trim();
  if(!codePattern.test(code))return {ok:false,field:'code'};
  if(!name||[...name].length>160||badName.test(name))return {ok:false,field:'name'};
  const rawPhone=input.phone?.trim()??'';
  let phone:string|null=null;
  if(rawPhone){
    if(rawPhone.length>32||!phonePattern.test(rawPhone))return {ok:false,field:'phone'};
    const bare=rawPhone.replace(/[ ()-]/g,'');
    if(!/^\+?[0-9]{7,15}$/.test(bare))return {ok:false,field:'phone'};
    phone=bare;
  }
  const rawEmail=input.email?.trim()??'';
  let email:string|null=null;
  if(rawEmail){
    if(rawEmail.length>254||!emailPattern.test(rawEmail))return {ok:false,field:'email'};
    const [local,domain]=rawEmail.split('@') as [string,string];
    if(local.length>64||local.startsWith('.')||local.endsWith('.')||local.includes('..'))return {ok:false,field:'email'};
    email=local+'@'+domain.toLowerCase();
  }
  return {ok:true,record:{code,name,phone,email}};
}
