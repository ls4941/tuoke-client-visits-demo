window.demoApi=(()=>{
'use strict';
const XLS_MAIN='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const XLS_REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL='http://schemas.openxmlformats.org/package/2006/relationships';
const CT='http://schemas.openxmlformats.org/package/2006/content-types';
const DRAW='http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const DRAW_MAIN='http://schemas.openxmlformats.org/drawingml/2006/main';
const xmlHeader='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
function xml(value) {
  return String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
    .replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
}
function columnLabel(index) {
  let result='';
  for(let number=index+1;number>0;number=Math.floor((number-1)/26)) result=String.fromCharCode(65+(number-1)%26)+result;
  return result;
}
function sheet(rows,photoColumn,photoRows) {
  const cols=rows[0].map((label,index)=>'<col min="'+(index+1)+'" max="'+(index+1)+'" width="'+(index===photoColumn?24:index===0?18:25)+'" customWidth="1"/>').join('');
  const data=rows.map((row,index)=>{
    const cells=row.map((value,col)=>{
      const ref=columnLabel(col)+(index+1);
      const style=index===0?' s="1"':'';
      if (typeof value==='number') return '<c r="'+ref+'"'+style+'><v>'+value+'</v></c>';
      return '<c r="'+ref+'" t="inlineStr"'+style+'><is><t xml:space="preserve">'+xml(value)+'</t></is></c>';
    }).join('');
    const count=photoRows?.get(index);
    return '<row r="'+(index+1)+'"'+(count?' ht="'+(count*61)+'" customHeight="1"':'')+'>'+cells+'</row>';
  }).join('');
  return xmlHeader+'<worksheet xmlns="'+XLS_MAIN+'" xmlns:r="'+XLS_REL+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+
    cols+'</cols><sheetData>'+data+'</sheetData><autoFilter ref="A1:'+columnLabel(rows[0].length-1)+rows.length+'"/>'+(photoRows?.size?'<drawing r:id="rId1"/>':'')+'</worksheet>';
}
function rels(items) {
  return xmlHeader+'<Relationships xmlns="'+PKG_REL+'">'+items.map(([id,type,target])=>'<Relationship Id="'+id+'" Type="'+XLS_REL+'/'+type+'" Target="'+target+'"/>').join('')+'</Relationships>';
}
function picture(photo,index,column) {
  const marker='<xdr:from><xdr:col>'+column+'</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>'+photo.row+'</xdr:row><xdr:rowOff>'+((photo.slot*81+5)*9525)+'</xdr:rowOff></xdr:from>';
  return '<xdr:oneCellAnchor>'+marker+'<xdr:ext cx="1238250" cy="695325"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="'+(index+1)+'" name="Photo '+(index+1)+'"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId'+(index+1)+'"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>';
}
function crc32(bytes) {
  let value=0xffffffff;
  for (const byte of bytes) {
    value^=byte;
    for(let bit=0;bit<8;bit++) value=(value>>>1)^((value&1)?0xedb88320:0);
  }
  return (value^0xffffffff)>>>0;
}
function zipStore(entries) {
  const ordered=[];
  const directory=[];
  let offset=0;
  let dirSize=0;
  for (const [name,value] of entries) {
    const filename=bytesOf.encode(name);
    const data=typeof value==='string'?bytesOf.encode(value):value;
    const crc=crc32(data);
    const head=new Uint8Array(30+filename.length);
    const local=new DataView(head.buffer);
    local.setUint32(0,0x04034b50,true);
    local.setUint16(4,20,true);
    local.setUint16(12,33,true);
    local.setUint32(14,crc,true);
    local.setUint32(18,data.length,true);
    local.setUint32(22,data.length,true);
    local.setUint16(26,filename.length,true);
    head.set(filename,30);
    ordered.push(head,data);
    const central=new Uint8Array(46+filename.length);
    const view=new DataView(central.buffer);
    view.setUint32(0,0x02014b50,true);
    view.setUint16(4,20,true);
    view.setUint16(6,20,true);
    view.setUint16(14,33,true);
    view.setUint32(16,crc,true);
    view.setUint32(20,data.length,true);
    view.setUint32(24,data.length,true);
    view.setUint16(28,filename.length,true);
    view.setUint32(42,offset,true);
    central.set(filename,46);
    directory.push(central);
    offset+=head.length+data.length;
    dirSize+=central.length;
  }
  const tail=new Uint8Array(22);
  const end=new DataView(tail.buffer);
  end.setUint32(0,0x06054b50,true);
  end.setUint16(8,directory.length,true);
  end.setUint16(10,directory.length,true);
  end.setUint32(12,dirSize,true);
  end.setUint32(16,offset,true);
  return new Blob([...ordered,...directory,tail]);
}
function offsetText(value) {
  if (value===undefined) return '';
  if (value===0) return '准时';
  if (Math.abs(value)<60000) return '相差不足 1 分钟';
  const minutes=Math.floor(Math.abs(value)/60000);
  return (value>0?'迟到 ':'提前 ')+Math.floor(minutes/60)+' 小时 '+(minutes%60)+' 分钟';
}
async function exportWorkbook(env,visits,org) {
  const employeeName=id=>org.people[id]?.name??'';
  const employees=org.employees;
  const header=['拜访编号','状态','客户类型','拜访客户公司名称','客户联系人','客户联系电话','是否已合作','发起部门','登记人','所有拜访人','登记时间','原约定时间','原客户地址','最新约定时间','最新客户地址','现场照片','无照片原因','现场打卡人','现场打卡时间','现场定位','时间偏差','偏差原因','实际到访时间（补录）','地点（补录）','补录原因','补录提交时间','补录状态','审批人','处理时间','审核意见','撤销人','撤销时间','撤销原因','关联原记录','改约及操作记录'];
  const photoColumn=header.indexOf('现场照片');
  const pictures=[];
  const photoRows=new Map();
  let pictureBytes=0;
  const rows=[header];
  for (const [index,visit] of visits.entries()) {
    for (const [slot,photo] of visit.photos.entries()) {
      const object=await env.BUCKET.get(photo.key);
      must(object,'有照片暂不可读取，请重试。',503);
      pictureBytes+=object.size;
      must(pictureBytes<=24*1024*1024,'本次导出照片超过 24 MB，请缩小日期范围后重试。');
      const data=new Uint8Array(await object.arrayBuffer());
      pictures.push({row:index+1,slot,extension:photo.type==='image/png'?'png':'jpeg',data});
      photoRows.set(index+1,slot+1);
    }
    const review=visit.review??{};
    const check=visit.check;
    rows.push([visit.id,statusLabel[visit.status],visit.plan.kind==='old'?'老客户':'新客户',visit.plan.name,visit.plan.contact??'未登记',visit.plan.contactPhone??'',cooperationName(visit.plan.cooperation),visit.dept,employeeName(visit.owner),
      participants(visit).map(employeeName).join('、'),time(visit.created),time(visit.original.appointment),visit.original.address,time(visit.plan.appointment),visit.plan.address,
      '',visit.noPhoto,check?employeeName(visit.owner):'',time(check?.at),check?(check.mock?'模拟定位':check.lat+', '+check.lng):'',offsetText(visit.offset),
      visit.offsetReason,time(review.at),review.place,review.reason,time(review.requested),
      ({pending:'待审核',approved:'已通过',returned:'已退回',exempt:'免审'})[review.decision],employeeName(review.reviewer),time(review.decided),review.note,
      employeeName(visit.void?.actor),time(visit.void?.at),visit.void?.reason,visit.replaces,
      visit.history.map(event=>time(event.at)+' '+employeeName(event.actor)+' '+event.kind+' '+event.detail).join('\n')]);
  }
  const totals=new Map(employees.map(employee=>[employee.id,{new:0,old:0}]));
  const valid=visits.filter(visit=>visit.status==='done');
  for (const visit of valid) for (const id of participants(visit)) totals.get(id)[visit.plan.kind]++;
  const summary=[['员工编号','姓名','部门','有效参与次数','新客户拜访','老客户拜访'],
    ...employees.map(employee=>{
      const count=totals.get(employee.id);
      return [employee.id,employee.name,employee.dept,count.new+count.old,count.new,count.old];
    }),
    ['','公司去重合计','全公司',valid.length,valid.filter(visit=>visit.plan.kind==='new').length,valid.filter(visit=>visit.plan.kind==='old').length]
  ];
  const overrides=[
    ['/xl/workbook.xml','spreadsheetml.sheet.main'],
    ['/xl/styles.xml','spreadsheetml.styles'],
    ['/xl/worksheets/sheet1.xml','spreadsheetml.worksheet'],
    ['/xl/worksheets/sheet2.xml','spreadsheetml.worksheet']
  ];
  if (pictures.length) overrides.push(['/xl/drawings/drawing1.xml','drawing+xml']);
  const types=xmlHeader+'<Types xmlns="'+CT+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>'+
    overrides.map(([path,type])=>'<Override PartName="'+path+'" ContentType="application/vnd.openxmlformats-officedocument.'+(type.endsWith('+xml')?type:type+'+xml')+'"/>').join('')+'</Types>';
  const styles=xmlHeader+'<styleSheet xmlns="'+XLS_MAIN+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF126B5A"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  const entries=[
    ['[Content_Types].xml',types],
    ['_rels/.rels',rels([['rId1','officeDocument','xl/workbook.xml']])],
    ['xl/workbook.xml',xmlHeader+'<workbook xmlns="'+XLS_MAIN+'" xmlns:r="'+XLS_REL+'"><sheets><sheet name="拜访明细" sheetId="1" r:id="rId1"/><sheet name="人员统计" sheetId="2" r:id="rId2"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels',rels([['rId1','worksheet','worksheets/sheet1.xml'],['rId2','worksheet','worksheets/sheet2.xml'],['rId3','styles','styles.xml']])],
    ['xl/styles.xml',styles],
    ['xl/worksheets/sheet1.xml',sheet(rows,photoColumn,photoRows)],
    ['xl/worksheets/sheet2.xml',sheet(summary,-1)]
  ];
  if (pictures.length) {
    entries.push(['xl/worksheets/_rels/sheet1.xml.rels',rels([['rId1','drawing','../drawings/drawing1.xml']])]);
    entries.push(['xl/drawings/drawing1.xml',xmlHeader+'<xdr:wsDr xmlns:xdr="'+DRAW+'" xmlns:a="'+DRAW_MAIN+'" xmlns:r="'+XLS_REL+'">'+pictures.map((photo,index)=>picture(photo,index,photoColumn)).join('')+'</xdr:wsDr>']);
    entries.push(['xl/drawings/_rels/drawing1.xml.rels',rels(pictures.map((photo,index)=>['rId'+(index+1),'image','../media/image'+(index+1)+'.'+photo.extension]))]);
    entries.push(...pictures.map((photo,index)=>['xl/media/image'+(index+1)+'.'+photo.extension,photo.data]));
  }
  return zipStore(entries);
}

const TOP = 'U01';
const HR = 'U03';
const groups = [
  ['总经办', [2,4], TOP], ['业务三部', [6,7,8,9,10,11], 'U05'],
  ['业务五部', [12,13,14,15,16,17], 'U12'], ['业务六部', [18,19,20,21], 'U18'],
  ['业务七部', [22,23,24,25,26], 'U22'], ['业务八部', [27,28,29], 'U27'],
  ['业务九部', [30,31,32,33], 'U30'], ['财务部', [34,35,36,37], 'U34'],
  ['人资部', [3], TOP]
];
const employeeId = n => 'U' + String(n).padStart(2, '0');
const managers = {
  U01: ['模拟总经理', '总经办', '最高管理员', null],
  U02: ['模拟业务总监', '总经办', '二级负责人', 'U01'],
  U03: ['模拟人资专员', '人资部', '人资 · 统计与账号管理', 'U01'],
  U05: ['模拟业务副总', '业务三部', '二级负责人', 'U01'],
  U12: ['模拟五部主管', '业务五部', '三级负责人', 'U01'],
  U18: ['模拟六部主管', '业务六部', '三级负责人', 'U01'],
  U22: ['模拟七部主管', '业务七部', '三级负责人', 'U01'],
  U27: ['模拟八部主管', '业务八部', '三级负责人', 'U02'],
  U30: ['模拟九部主管', '业务九部', '三级负责人', 'U02'],
  U34: ['模拟财务经理', '财务部', '三级负责人', 'U01']
};
const employees = Array.from({length:37}, (_, index) => {
  const id = employeeId(index + 1);
  const manager = managers[id];
  const group = groups.find(([,members]) => members.includes(index + 1));
  return {id, name:manager?.[0] ?? '模拟员工 ' + id.slice(1), dept:manager?.[1] ?? group?.[0] ?? '总经办',
    role:manager?.[2] ?? ([7,9].includes(index + 1) ? '四级负责人' : '员工'), superior:manager?.[3] ?? group?.[2] ?? TOP};
});
function makeOrganization(employees,prefix) {
  return {employees,people:Object.fromEntries(employees.map(person=>[person.id,person])),prefix,
    top:prefix+'01',hr:prefix+'03',salesLead:prefix+'02'};
}
const demoOrganization=makeOrganization(employees,'U');
const statusLabel = {planned:'待打卡', checked:'待补齐资料', pending:'待补录审核', returned:'补录已退回', done:'已提交', withdrawn:'已撤回', void:'已撤销'};
const sampleCustomers = [
  {id:'sample1',name:'青禾家居（模拟）',kind:'new',address:'宁波市鄞州区模拟产业园 1 号'},
  {id:'sample2',name:'海桥贸易（模拟）',kind:'old',address:'宁波市北仑区模拟商务楼 8 号'},
  {id:'sample3',name:'远帆户外（模拟）',kind:'new',address:'宁波市海曙区模拟展贸中心 6 号'}
];
const DAY = 86400000;
class RuleError extends Error { constructor(message, status=400) { super(message); this.status=status; } }
function must(value, message, status=400) { if (!value) throw new RuleError(message,status); }
function field(value, label, limit=300, required=true) {
  const result = typeof value === 'string' ? value.trim() : '';
  must(!required || result, '请填写' + label);
  must(result.length <= limit, label + '最多 ' + limit + ' 字');
  return result;
}
function instant(value, label) {
  const date = Date.parse(value);
  must(typeof value==='string' && Number.isFinite(date), '请填写有效的' + label);
  return new Date(date).toISOString();
}
function dateOnly(value) {return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';}
const time = value => value ? new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : '';
const iso = () => new Date().toISOString();
const bytesOf = new TextEncoder();
const headers = {'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
function json(data, status=200) {return Response.json(data,{status,headers});}
function managerFor(dept,org) {
  const manager=groups.find(([name])=>name===dept)?.[2]??TOP;
  return org.prefix+manager.slice(1);
}
function mayManage(id,dept,org) {
  return id===org.top || id===managerFor(dept,org) || (id===org.hr && dept==='人资部') ||
    (id===org.salesLead && ['业务八部','业务九部'].includes(dept));
}
function mayExport(id,org) {return id===org.top || id===org.hr;}
function participants(visit) {return [visit.owner,...visit.team];}
function reviewerFor(visit,org) {
  const attending=participants(visit);
  if (attending.includes(org.top)) return null;
  let id=managerFor(visit.dept,org);
  while (attending.includes(id)) id=org.people[id]?.superior??org.top;
  return id;
}
function visible(visit,id,org) {
  return participants(visit).includes(id) || mayManage(id,visit.dept,org) || visit.review?.reviewer===id;
}
function mayEditVisitContact(visit,id,org) {
  return !['void','withdrawn'].includes(visit.status)&&(visit.owner===id||mayManage(id,visit.dept,org));
}
function visitView(visit,id,org) {
  const {followup: legacyFollowup,draftPhotos,...record}=visit;
  if(visit.owner===id&&draftPhotos?.length)record.draftPhotos=draftPhotos.map(({id,name})=>({id,name}));
  return {...record,canReview:visit.status==='pending' && visit.review?.reviewer===id,
    canEditContact:mayEditVisitContact(visit,id,org),
    canVoid:visit.status==='done' && mayManage(id,visit.dept,org)};
}
function log(visit, actor, kind, detail) {
  visit.history.push({actor,kind,detail,at:iso()});
}
const records=new Map();
const followups=new Map();
const extraCustomers=new Map();
const photos=new Map();
const photoUrls=new Map();
const demoEnv={BUCKET:{
  async put(key,bytes,options) {
    photos.set(key,new Blob([bytes],{type:options.httpMetadata.contentType}));
  },
  async get(key) {
    const photo=photos.get(key);
    return photo?{size:photo.size,body:photo.stream(),arrayBuffer:()=>photo.arrayBuffer()}:null;
  },
  async delete(key) {
    photos.delete(key);
    if (photoUrls.has(key)) URL.revokeObjectURL(photoUrls.get(key));
    photoUrls.delete(key);
  }
}};
async function listVisits() {
  return [...records.values()].map(record=>structuredClone(record)).sort((a,b)=>b.created.localeCompare(a.created));
}
async function oneVisit(env,id) {
  const record=records.get(id);
  must(record,'这条拜访记录不存在。',404);
  return structuredClone(record);
}
async function insertVisit(env,visit) {
  if(records.has(visit.id))return false;
  records.set(visit.id,structuredClone({...visit,revision:1}));
  return true;
}
async function updateVisit(env,visit) {
  must(records.get(visit.id)?.revision===visit.revision,'记录已更新，请刷新后重试。',409);
  visit.revision+=1;
  records.set(visit.id,structuredClone(visit));
}
async function listCustomers() {
  return [...sampleCustomers,...extraCustomers.values()];
}
async function saveCustomer(env,input) {
  const name=field(input.name,'客户名称',100);
  const address=field(input.address,'客户地址');
  const id=encodeURIComponent(name.toLowerCase()+'|'+address.toLowerCase());
  extraCustomers.set(id,{id,name,address,kind:input.kind==='old'?'old':'new'});
}
async function getCustomerFlow(env,visits,owner) {
  return customerFlow(visits,[...followups.values()].filter(row=>row.owner===owner),owner);
}
function photoUrl(key) {
  if (!photos.has(key)) return '';
  if (!photoUrls.has(key)) photoUrls.set(key,URL.createObjectURL(photos.get(key)));
  return photoUrls.get(key);
}
function seed() {
  const now=Date.now();
  const at=minutes=>new Date(now+minutes*60000).toISOString();
  const details=[
    {status:'planned',time:0,created:-20,contact:'周经理',cooperation:'no'},
    {status:'done',time:-1440,created:-1510,contact:'林经理',cooperation:'yes'},
    {status:'pending',time:-180,created:-230,contact:'许经理',cooperation:'no'}
  ];
  const visitor=demoOrganization.people.U06;
  details.forEach((item,index)=>{
    const customer=sampleCustomers[index];
    const plan={name:customer.name,address:customer.address,kind:customer.kind,appointment:at(item.time),
      contact:item.contact,contactPhone:'+1 202-555-010'+index,cooperation:item.cooperation};
    Object.assign(customer,{contact:item.contact,contactPhone:'+1 202-555-010'+index,cooperation:item.cooperation});
    const id='00000000-0000-4000-8000-00000000000'+(index+1);
    const visit={id,revision:1,created:at(item.created),owner:visitor.id,dept:visitor.dept,
      team:index===0?['U07']:[],plan,original:{...plan},status:item.status,photos:[],
      history:[{actor:visitor.id,kind:'登记拜访',detail:customer.address,at:at(item.created)}]};
    if(index===1) {
      visit.check={at:at(item.time+7),lat:null,lng:null,accuracy:null,mock:true};
      visit.offset=420000;
      visit.submittedAt=at(item.time+10);
      visit.noPhoto='演示记录：客户现场不便拍照。';
      visit.history.push({actor:visitor.id,kind:'提交拜访',detail:'模拟已完成拜访',at:visit.submittedAt});
    }
    if(index===2) {
      visit.review={reviewer:'U05',at:at(item.time),place:customer.address,reason:'现场手机无法取得定位，申请补录。',requested:at(item.time+15),decision:'pending',decided:null};
      visit.noPhoto='演示记录：客户现场不便拍照。';
      visit.history.push({actor:visitor.id,kind:'申请补录',detail:visit.review.reason,at:visit.review.requested});
    }
    records.set(id,visit);
  });
}
function cooperationName(value) {
  return value==='yes'?'已合作':value==='no'?'未合作':'未登记';
}
function schedule(input) {
  const name=field(input.name,'拜访客户公司名称',100);
  const contact=field(input.contact,'客户联系人',80);
  must(input.cooperation==='yes' || input.cooperation==='no','请选择是否已合作。');
  return {name,contact,cooperation:input.cooperation,address:field(input.address,'客户地址'),
    kind:input.kind==='old'?'old':'new',appointment:instant(input.appointment,'约定时间')};
}
async function createVisit(env,input,actor,org) {
  const plan=schedule(input);
  const contactPhone=field(input.contactPhone,'客户联系电话',50,false);
  if(contactPhone)plan.contactPhone=contactPhone;
  const team=[...new Set(Array.isArray(input.team)?input.team:[])].filter(id=>id!==actor);
  must(team.every(id=>Object.hasOwn(org.people,id)),'请重新选择同行人。');
  const registrationId=input.registrationId;
  must(registrationId===undefined||(typeof registrationId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(registrationId)),'登记草稿编号无效。');
  const visit={id:registrationId??crypto.randomUUID(),created:iso(),owner:actor,dept:org.people[actor].dept,team,
    plan,original:{...plan},status:'planned',photos:[],history:[]};
  if (input.replaces) {
    const previous=await oneVisit(env,input.replaces);
    must(previous.owner===actor && ['void','withdrawn'].includes(previous.status),'无法从这条记录重新登记。',403);
    visit.replaces=previous.id;
  }
  log(visit,actor,'登记拜访',time(plan.appointment) + ' · ' + plan.address);
  const inserted=await insertVisit(env,visit);
  if(!inserted){
    const existing=await oneVisit(env,visit.id);
    must(existing.owner===actor,'登记草稿编号冲突，请重新打开登记表。',409);
    return visitView(existing,actor,org);
  }
  return visitView(visit,actor,org);
}
async function savePhotos(env,visit,files) {
  must(files.length<=6,'每次最多上传 6 张照片。');
  if (files.length) must(env.BUCKET,'照片空间暂不可用。',503);
  const photos=[];
  try {
    for (const file of files) {
      must(file.size<=3*1024*1024 && file.size>0,'每张照片须小于 3 MB。');
      const data=new Uint8Array(await file.arrayBuffer());
      const png=data[0]===137 && data[1]===80 && data[2]===78 && data[3]===71;
      const jpeg=data[0]===255 && data[1]===216 && data[2]===255;
      must(png || jpeg,'请上传 JPEG 或 PNG 照片。');
      const type=png?'image/png':'image/jpeg';
      const key=visit.id+'/'+crypto.randomUUID();
      await env.BUCKET.put(key,data,{httpMetadata:{contentType:type}});
      photos.push({key,type});
    }
    return photos;
  } catch(error) {
    await Promise.allSettled(photos.map(photo=>env.BUCKET.delete(photo.key)));
    throw error;
  }
}
async function stageArrivalPhoto(request,env,visit,action) {
  const staged=visit.draftPhotos??[];
  const upload=action==='uploadphoto';
  const input=upload?await request.formData():await request.json();
  const id=upload?input.get('id'):input.id;
  must(typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id),'照片编号无效。');
  const existing=staged.find(photo=>photo.id===id);
  if(!upload){
    if(existing){
      visit.draftPhotos=staged.filter(photo=>photo.id!==id);
      await updateVisit(env,visit);
      await Promise.allSettled([env.BUCKET.delete(existing.key)]);
    }
    return {id};
  }
  if(existing)return {id};
  must(staged.length<6,'最多上传 6 张照片，请先移除不用的照片。');
  const file=input.get('photo');
  must(file&&typeof file!=='string','请选择照片。');
  const [stored]=await savePhotos(env,visit,[file]);
  visit.draftPhotos=[...staged,{...stored,id,name:field(file.name.slice(0,120),'照片名称',120,false)||'现场照片'}];
  try {await updateVisit(env,visit);}
  catch(error){
    await Promise.allSettled([env.BUCKET.delete(stored.key)]);
    throw error;
  }
  return {id};
}
async function applyVisitAction(request,env,visit,action,actor,org) {
  const owner=visit.owner===actor;
  let uploaded=[];
  let replacedPhotos=[];
  if(action==='uploadphoto'||action==='discardphoto'){
    must(owner&&['planned','checked','returned'].includes(visit.status),'当前账号无法上传该拜访的照片。',403);
    return stageArrivalPhoto(request,env,visit,action);
  }
  if (action==='edit') {
    must(owner && visit.status==='planned','只有发起人可在打卡前改约。',403);
    const input=await request.json();
    const reason=field(input.reason,'改约原因');
    const previous=visit.plan;
    visit.plan={...previous,address:field(input.address,'客户地址'),appointment:instant(input.appointment,'约定时间')};
    must(visit.plan.address!==previous.address || visit.plan.appointment!==previous.appointment,'约定时间或地址至少修改一项。');
    log(visit,actor,'修改约定',time(previous.appointment)+' · '+previous.address+' → '+time(visit.plan.appointment)+' · '+visit.plan.address+'。原因：'+reason);
  } else if (action==='contact') {
    must(mayEditVisitContact(visit,actor,org),'当前账号无权编辑该客户的联系电话。',403);
    const input=await request.json();
    must(typeof input.contactPhone==='string','请输入联系电话。');
    visit.plan.contactPhone=field(input.contactPhone,'客户联系电话',50,false);
    log(visit,actor,'编辑联系电话','');
  } else if (action==='withdraw') {
    must(owner && ['planned','returned'].includes(visit.status),'该记录当前无法撤回。',403);
    visit.status='withdrawn';
    replacedPhotos=visit.draftPhotos??[];
    delete visit.draftPhotos;
    log(visit,actor,'撤回登记','');
  } else if (action==='check') {
    must(owner && visit.status==='planned','只有发起人可为待打卡拜访定位。',403);
    const {lat,lng,accuracy,simulate}=await request.json();
    must(org.prefix==='U' || simulate!==true,'真实拜访请使用实地定位或补录。');
    must(simulate===true || (typeof lat==='number' && Math.abs(lat)<=90 && typeof lng==='number' && Math.abs(lng)<=180),'定位数据无效。');
    visit.check={at:iso(),lat:simulate?null:lat,lng:simulate?null:lng,accuracy:simulate?null:(Number.isFinite(accuracy)?accuracy:null),mock:simulate===true};
    visit.status='checked';
    log(visit,actor,'定位打卡',simulate?'测试模拟定位':'浏览器定位');
  } else if (action==='finish' || action==='manual') {
    const manual=action==='manual';
    must(owner && (manual?['planned','returned'].includes(visit.status):visit.status==='checked'),'该记录当前不能提交到访资料。',403);
    const form=await request.formData();
    const files=form.getAll('photos').filter(file=>typeof file!=='string' && file.size);
    const newNoPhoto=field(form.get('noPhoto'),'无照片原因',300,false);
    const tokens=form.getAll('photoToken');
    must(tokens.length+files.length<=6&&new Set(tokens).size===tokens.length,'每次最多提交 6 张不同的照片。');
    const staged=visit.draftPhotos??[];
    const selected=tokens.map(token=>staged.find(photo=>photo.id===token));
    must(selected.every(Boolean),'有照片尚未上传，请重新提交。');
    const keepPhotos=!files.length&&!selected.length&&!newNoPhoto&&visit.photos.length>0;
    must(files.length || selected.length || newNoPhoto || keepPhotos,'请上传照片或填写无照片原因。');
    const at=manual?instant(form.get('actual'),'实际到访时间'):visit.check.at;
    must(!manual || Date.parse(at)<=Date.now()+60000,'补录的实际到访时间不能晚于现在。');
    const offset=Date.parse(at)-Date.parse(visit.plan.appointment);
    const offsetReason=field(form.get('offsetReason'),'时间偏差原因',300,Math.abs(offset)>DAY);
    if (manual) {
      const reviewer=reviewerFor(visit,org);
      visit.review={reviewer,at,place:field(form.get('place'),'实际到访地点'),reason:field(form.get('manualReason'),'补录原因'),
        requested:iso(),decision:reviewer?'pending':'exempt',decided:reviewer?null:iso()};
      visit.status=reviewer?'pending':'done';
      log(visit,actor,reviewer?'申请补录':'补录免审',visit.review.reason);
    } else {
      visit.status='done';
      log(visit,actor,'提交拜访','');
    }
    visit.offset=offset;
    visit.offsetReason=offsetReason;
    visit.noPhoto=files.length||selected.length||keepPhotos?'':newNoPhoto;
    replacedPhotos=staged.filter(photo=>!tokens.includes(photo.id));
    if(!keepPhotos){
      uploaded=await savePhotos(env,visit,files);
      replacedPhotos.push(...visit.photos);
      visit.photos=[...selected.map(({key,type})=>({key,type})),...uploaded];
    }
    delete visit.draftPhotos;
  } else if (action==='approve' || action==='return') {
    must(visit.status==='pending' && visit.review?.reviewer===actor,'这条补录申请应由指定负责人处理。',403);
    const accepted=action==='approve';
    const input=await request.json();
    const note=field(input.note,'退回原因',300,!accepted);
    Object.assign(visit.review,{decision:accepted?'approved':'returned',decided:iso(),note});
    visit.status=accepted?'done':'returned';
    log(visit,actor,accepted?'补录通过':'补录退回',note);
  } else if (action==='void') {
    must(visit.status==='done' && mayManage(actor,visit.dept,org),'当前账号无权撤销这条记录。',403);
    const input=await request.json();
    visit.void={actor,reason:field(input.reason,'撤销原因'),at:iso()};
    visit.status='void';
    log(visit,actor,'撤销已提交拜访',visit.void.reason);
  } else {
    throw new RuleError('该操作不存在。',404);
  }
  if (visit.status==='done' && !visit.submittedAt) visit.submittedAt=action==='contact'?submittedAt(visit):iso();
  try {await updateVisit(env,visit);}
  catch(error) {
    await Promise.allSettled(uploaded.map(photo=>env.BUCKET.delete(photo.key)));
    throw error;
  }
  await Promise.allSettled(replacedPhotos.map(photo=>env.BUCKET.delete(photo.key)));
  return visitView(visit,actor,org);
}
function filterVisits(visits,query) {
  return visits.filter(visit=>{
    const day=new Date(visit.check?.at ?? visit.review?.at ?? visit.plan.appointment).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});
    return (!query.get('from') || day>=query.get('from')) && (!query.get('to') || day<=query.get('to')) &&
      (!query.get('department') || visit.dept===query.get('department')) &&
      (!query.get('employee') || participants(visit).includes(query.get('employee'))) &&
      (!query.get('kind') || visit.plan.kind===query.get('kind')) &&
      (!query.get('status') || visit.status===query.get('status'));
  });
}
function customerKey(name) {
  return name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
}
function submittedAt(visit) {
  return visit.submittedAt ?? visit.review?.decided ?? visit.check?.at ?? visit.created;
}
function customerFlow(visits, followups, owner) {
  const grouped=new Map();
  const byVisit=new Map(followups.map(followup=>[followup.visit_id,followup]));
  for(const visit of visits) {
    if (visit.owner!==owner) continue;
    const key=customerKey(visit.plan.name);
    if (!grouped.has(key)) grouped.set(key,[]);
    grouped.get(key).push(visit);
  }
  return [...grouped].map(([id,records])=>{
    const activeRecords=records.filter(visit=>!['void','withdrawn'].includes(visit.status));
    const mostRecent=activeRecords[0]??records[0];
    const latestSubmitted=activeRecords.filter(visit=>visit.status==='done')
      .sort((a,b)=>submittedAt(b).localeCompare(submittedAt(a)))[0];
    const resolved=byVisit.get(latestSubmitted?.id);
    const stage= !activeRecords.length ? 'inactive' : !latestSubmitted ? 'booking' : !resolved ? 'waiting' :
      mostRecent.status!=='done' && mostRecent.created>=latestSubmitted.created ? 'booking' : resolved.decision;
    return {id,name:mostRecent.plan.name,address:mostRecent.plan.address,kind:mostRecent.plan.kind,
      next:resolved?.next_date??'',stage,actionVisit:stage==='waiting'?latestSubmitted.id:null,
      records:records.map(visit=>({id:visit.id,status:visit.status,appointment:visit.plan.appointment,
        arrived:visit.check?.at??visit.review?.at??null,resolution:byVisit.get(visit.id)??null,
        legacy:visit.status==='done'?visit.followup??null:null}))};
  });
}
async function finishCustomerFollowup(env,visits,visitId,owner,input) {
  const flows=await getCustomerFlow(env,visits,owner);
  must(flows.some(flow=>flow.actionVisit===visitId),'仅发起人可处理当前待跟进客户。',409);
  must(input.decision==='continue' || input.decision==='stop','请选择继续跟进或结束合作。');
  const outcome=field(input.outcome,'拜访结果及原因',500);
  const next=input.decision==='continue'?dateOnly(input.next):null;
  if (input.decision==='continue') {
    const parsed=next ? new Date(next+'T00:00:00Z') : null;
    must(parsed && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10)===next,'请填写有效的下次跟进日期。');
  }
  must(!followups.has(visitId),'该拜访状态已变化，请刷新客户流。',409);
  followups.set(visitId,{visit_id:visitId,owner,decision:input.decision,outcome,next_date:next,completed_at:iso()});
}
function localDay(value=Date.now()) {
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
}
function reminderRecipients(org,actor) {
  const sender=org.people[actor];
  if(!sender)return [];
  const chinese=new Intl.Collator('zh-CN');
  return [...org.employees].sort((a,b)=>Number(b.dept===sender.dept)-Number(a.dept===sender.dept)||
    chinese.compare(a.dept,b.dept)||chinese.compare(a.name,b.name)||a.id.localeCompare(b.id));
}
async function dailyTodoSnapshot(env,knownOrg) {
  const records=await listVisits(env);
  const org=knownOrg;
  const results=[...followups.values()];
  const day=localDay();
  const counts=new Map();
  const add=(id,type,key)=>{
    if (!org.people[id]) return;
    if (!counts.has(id)) counts.set(id,{employee:id,reviews:0,visits:0,followups:0,tasks:[]});
    const result=counts.get(id);
    result[type]++;
    result.tasks.push(type+':'+key);
  };
  for(const visit of records) {
    if (visit.status==='pending' && visit.review?.reviewer) add(visit.review.reviewer,'reviews',visit.id+':'+visit.review.requested);
    if (visit.status==='planned' && localDay(visit.plan.appointment)===day) add(visit.owner,'visits',visit.id+':'+visit.plan.appointment);
  }
  for (const employee of org.employees) for (const flow of customerFlow(records,results,employee.id)) {
    if (flow.stage==='waiting') add(employee.id,'followups',flow.actionVisit);
    if (flow.stage==='continue' && flow.next<=day) add(employee.id,'followups',flow.id+':'+flow.next);
  }
  return {day,counts};
}
const remindersSent=new Map();

async function demoReminderRoster(env,org,actor) {
  const permitted=reminderRecipients(org,actor);
  must(permitted.length,'当前身份没有可提醒的员工。',403);
  const {day,counts}=await dailyTodoSnapshot(env,org);
  const rows=permitted.map(employee=>{
    const todo=counts.get(employee.id);
    return {id:employee.id,name:employee.name,department:employee.dept,email:employee.id.toLowerCase()+'@example.test',
      visits:todo?.visits??0,reviews:todo?.reviews??0,followups:todo?.followups??0,
      sentAt:remindersSent.get(actor+':'+employee.id)??null};
  });
  return {day,rows};
}

async function demoReminder(request,env,org,actor,send) {
  const {id}=await request.json();
  must(reminderRecipients(org,actor).some(employee=>employee.id===id),'没有权限提醒该员工。',403);
  const {day,rows}=await demoReminderRoster(env,org,actor);
  const employee=rows.find(row=>row.id===id);
  if (!send) return json({employee,day});
  const sentAt=iso();
  remindersSent.set(actor+':'+id,sentAt);
  return json({ok:true,sentAt});
}
function mapProfiles(records, followups, entries, actor, org) {
  const allowed=records.filter(visit=>visit.status==='done' && visible(visit,actor,org));
  const byVisit=new Map(allowed.map(visit=>[visit.id,visit]));
  const flows=new Map();
  for (const owner of new Set(allowed.map(visit=>visit.owner)))
    for (const flow of customerFlow(records,followups,owner))
      flows.set(owner+'|'+flow.id,flow);
  const groups=new Map();
  for (const visit of allowed.sort((a,b)=>submittedAt(b).localeCompare(submittedAt(a)))) {
    const key=customerKey(visit.plan.name);
    if (!groups.has(key)) {
      const flow=flows.get(visit.owner+'|'+key);
      groups.set(key,{key,name:visit.plan.name,address:visit.plan.address,contact:visit.plan.contact??'',contactPhone:visit.plan.contactPhone,
        cooperation:visit.plan.cooperation??null,lastVisit:submittedAt(visit),next:flow?.next??'',
        waiting:flow?.stage==='waiting'||(flow?.stage==='continue'&&flow.next<=localDay()),count:0,editVisit:null,pin:null,notes:[]});
    }
    const group=groups.get(key);
    if(group.contactPhone===undefined&&group.contact===(visit.plan.contact??''))group.contactPhone=visit.plan.contactPhone;
    group.count++;
    if (!group.editVisit && (visit.owner===actor||mayManage(actor,visit.dept,org))) group.editVisit=visit.id;
  }
  for (const item of entries) {
    const visit=byVisit.get(item.visit_id);
    if (!visit) continue;
    const group=groups.get(customerKey(visit.plan.name));
    if (item.kind==='pin' && !group.pin) group.pin={lat:item.lat,lng:item.lng,at:item.at};
    if (item.kind==='note' && group.notes.length<25) group.notes.push({text:item.body,at:item.at,author:org.people[item.actor]?.name??'员工'});
  }
  return [...groups.values()];
}
async function customerMapEndpoint(request,env,org,actor,pathname) {
  const records=await listVisits(env,org.prefix);
  if (pathname==='/api/customer-map' && request.method==='GET') {
    const [followups,entries]=await Promise.all([mapFollowups(env,org),mapEntries(env,org)]);
    return json({rows:mapProfiles(records,followups,entries,actor,org)});
  }
  must(request.method==='POST','此操作不可用。',405);
  const input=await request.json();
  const visit=records.find(row=>row.id===input.visitId);
  must(visit && visit.status==='done' && (visit.owner===actor||mayManage(actor,visit.dept,org)),'当前账号没有编辑该客户的权限。',403);
  const action=pathname.slice('/api/customer-map/'.length);
  const entry={id:crypto.randomUUID(),visit_id:visit.id,kind:action,actor,at:iso(),lat:null,lng:null,body:null};
  if (action==='pin') {
    must(Number.isFinite(input.lat)&&Math.abs(input.lat)<=90&&Number.isFinite(input.lng)&&Math.abs(input.lng)<=180,'请输入有效的经纬度。');
    entry.lat=input.lat;
    entry.lng=input.lng;
    entry.id='pin:'+visit.id;
  } else if (action==='note') {
    entry.body=field(input.text,'客户备注',500);
  } else {
    throw new RuleError('页面不存在。',404);
  }
  await putMapEntry(env,org,entry);
  return json({ok:true});
}
const localMapEntries=new Map();
async function mapEntries() {
  return [...localMapEntries.values()].sort((a,b)=>b.at.localeCompare(a.at));
}
async function mapFollowups() {
  return [...followups.values()];
}
async function putMapEntry(env,org,entry) {
  localMapEntries.set(entry.id,entry);
}
function seedMapExamples() {
  const staff=demoOrganization.people.U06;
  const examples=[
    ['海桥贸易（模拟）',29.96,121.72],
    ['朝阳采购中心（模拟）',39.91,116.43],
    ['南湾供应链（模拟）',22.54,114.06],
    ['北岸贸易（模拟）',1.31,103.85],
    ['莱茵采购（模拟）',51.23,6.78],
    ['滨湾外贸（模拟）',29.9612,121.722]
  ];
  for(const [i,[name,lat,lng]] of examples.entries()) {
    const id=i===0?'00000000-0000-4000-8000-000000000002':'00000000-0000-4000-9000-00000000000'+i;
    const date=new Date(Date.now()-(i+2)*86400000).toISOString();
    if (!records.has(id)) {
      const plan={name,address:['','','深圳市（示例）','新加坡（示例）','杜塞尔多夫（示例）'][i]||(i===5?'宁波市（示例）':'北京市（示例）'),
        kind:i%2?'old':'new',cooperation:i%2?'yes':'no',contact:'演示联系人',contactPhone:'+1 202-555-012'+i,appointment:date};
      records.set(id,{id,revision:1,created:date,owner:staff.id,dept:staff.dept,team:[],plan,original:{...plan},
        status:'done',photos:[],history:[],submittedAt:date,check:{at:date,lat:null,lng:null,accuracy:null,mock:true}});
    }
    localMapEntries.set('pin:'+id,{id:'pin:'+id,visit_id:id,kind:'pin',actor:staff.id,lat,lng,at:date});
  }
}
async function appFetch(request,env) {
  const {pathname,searchParams}=new URL(request.url);
  const method=request.method;
  const org=demoOrganization;
  const id=request.headers.get('x-demo-employee');
  must(Object.hasOwn(org.people,id??''),'请先选择模拟员工。',401);
  if (pathname==='/api/customer-map' || pathname.startsWith('/api/customer-map/')) return customerMapEndpoint(request,env,org,id,pathname);
  if (pathname==='/api/state' && method==='GET') {
    const records=await listVisits(env,org.prefix);
    const visits=records.filter(visit=>visible(visit,id,org)).map(visit=>visitView(visit,id,org));
    const [customers,flow]=await Promise.all([listCustomers(env,org),getCustomerFlow(env,records,id)]);
    return json({employees:org.employees,me:org.people[id],visits,customers,flow,canExport:mayExport(id,org),canRemind:reminderRecipients(org,id).length>0});
  }
  if (pathname==='/api/hr/reminder-roster' && method==='GET') return json(await demoReminderRoster(env,org,id));
  if (pathname==='/api/hr/remind-preview' && method==='POST') return demoReminder(request,env,org,id,false);
  if (pathname==='/api/hr/remind' && method==='POST') return demoReminder(request,env,org,id,true);
  const closure=pathname.match(/^\/api\/flow\/([a-f0-9-]+)\/finish$/);
  if (closure && method==='POST') {
    await finishCustomerFollowup(env,await listVisits(env,org.prefix),closure[1],id,await request.json());
    return json({ok:true});
  }
  if (pathname==='/api/visits' && method==='POST') return json(await createVisit(env,await request.json(),id,org),201);
  if (pathname==='/api/customers' && method==='POST') {
    await saveCustomer(env,await request.json(),org);
    return json({ok:true});
  }
  if (pathname==='/api/statistics' && method==='GET') {
    must(mayExport(id,org),'当前账号没有统计权限。',403);
    const visits=filterVisits(await listVisits(env,org.prefix),searchParams);
    return json({total:visits.length,valid:visits.filter(visit=>visit.status==='done').length});
  }
  if (pathname==='/api/export' && method==='GET') {
    must(mayExport(id,org),'当前账号没有导出权限。',403);
    const visits=filterVisits(await listVisits(env,org.prefix),searchParams);
    must(visits.length<=200,'单次最多导出 200 条，请缩小日期范围。');
    const output=await exportWorkbook(env,visits,org);
    return new Response(output,{headers:{...headers,'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition':'attachment; filename="client-visits.xlsx"'}});
  }
  const match=pathname.match(/^\/api\/visits\/([a-f0-9-]+)\/([a-z]+)(?:\/(\d+))?$/);
  if (match) {
    const visit=await oneVisit(env,match[1]);
    must(visit.owner.startsWith(org.prefix),'该拜访记录不存在。',404);
    if (match[2]==='photo' && method==='GET') {
      must(visible(visit,id,org),'无权查看这张照片。',403);
      const photo=visit.photos[Number(match[3])];
      must(photo,'照片不存在。',404);
      const object=await env.BUCKET.get(photo.key);
      must(object,'照片不存在。',404);
      return new Response(object.body,{headers:{...headers,'content-type':photo.type}});
    }
    if (method==='POST') return json(await applyVisitAction(request,env,visit,match[2],id,org));
  }
  throw new RuleError('页面不存在。',404);
}

seed();
seedMapExamples();
return {
  photoUrl,
  async request(path,options) {
    try {
      return await appFetch(new Request(new URL(path,'https://tuoke-demo.invalid'),options),demoEnv);
    } catch (error) {
      if (error instanceof RuleError) return json({error:error.message},error.status);
      console.error(error);
      return json({error:'演示操作未完成，请重试。'},500);
    }
  }
};
})();

// Natural Earth physical and transport layers, public domain.
// Natural Earth physical and transport layers, public domain.
// Natural Earth physical and transport layers, public domain.
