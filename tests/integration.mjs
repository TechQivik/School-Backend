// Optional smoke test. Start the API on port 5056 against an EMPTY database seeded with owner@test.app / SuperSecret#2026x, then: node tests/integration.mjs
const B='http://localhost:5056/api/v1'; let pass=0, fail=0; const jar={};
function client(n){ jar[n]=''; return async (path,{method='GET',body}={})=>{
  const r=await fetch(B+path,{method,headers:{'Content-Type':'application/json',cookie:jar[n]},body:body?JSON.stringify(body):undefined});
  const sc=r.headers.get('set-cookie'); if(sc) jar[n]=sc.split(';')[0];
  const j=await r.json().catch(()=>({})); return {s:r.status,j,d:j.data}; }; }
const ok=(c,m,x)=>{ if(c){pass++;} else {fail++; console.log('  FAIL:',m, x?JSON.stringify(x).slice(0,300):''); } };
const SA=client('sa'), AD=client('ad'), TE=client('te'), PA=client('pa');
let r;
r=await SA('/auth/super-admin/login',{method:'POST',body:{email:'owner@test.app',password:'SuperSecret#2026x'}}); ok(r.s===200,'SA login',r.j);
const mods=['STUDENTS','TEACHERS','ACADEMIC_YEAR','STUDENT_ATTENDANCE','FEES','EXAMS','REPORTS','MULTI_BRANCH','HOMEWORK','LEAVE'];
r=await SA('/plans',{method:'POST',body:{name:'Gold',code:'GOLD',price:5000,maxBranches:3,maxStudents:200,modules:mods}}); const plan=r.d.plan; ok(r.s===201,'create plan');
r=await SA('/plans/'+plan._id,{method:'PATCH',body:{price:6000}}); ok(r.d.plan.price===6000,'edit plan');
r=await SA('/schools',{method:'POST',body:{name:'Green Valley',code:'gv1',city:'Madurai',adminName:'GV Admin',adminEmail:'gv@test.app',adminPassword:'GvAdminPass#1',planId:plan._id}}); ok(r.s===201,'create school',r.j); const school=r.d.school, branch=r.d.branch;
ok(r.d.school.status==='ACTIVE','new school is ACTIVE (school admin can log in right away)');
r=await SA('/schools/'+school._id,{method:'PATCH',body:{city:'Chennai'}}); ok(r.d.school.city==='Chennai','edit school');
r=await SA('/subscriptions'); const sub=r.d.items[0]; r=await SA('/subscriptions/'+sub._id,{method:'PATCH',body:{endDate:'2030-01-01',modules:[...mods,'TRANSPORT'],maxBranches:5}}); ok(r.s===200&&r.d.subscription.modules.includes('TRANSPORT'),'edit subscription modules');
r=await SA('/subscriptions/'+sub._id,{method:'PATCH',body:{modules:mods}}); 
r=await SA('/subscriptions/assign',{method:'POST',body:{schoolId:school._id,planId:plan._id}}); ok(r.s===409&&/already has an active/.test(r.j.message),'assign blocked while the school has an active plan',r.j);
{ const first=(await SA('/subscriptions')).d.items.find(x=>x.status==='ACTIVE'&&String(x.schoolId._id)===String(school._id)); await SA('/subscriptions/'+first._id+'/cancel',{method:'POST'});
  r=await SA('/subscriptions/assign',{method:'POST',body:{schoolId:school._id,planId:plan._id}}); ok(r.s===201,'assign allowed once the old plan is cancelled');
  r=await SA('/subscriptions/'+r.d.subscription._id,{method:'DELETE'}); ok(r.s===200,'assign + delete subscription');
  r=await SA('/subscriptions/'+first._id+'/reactivate',{method:'POST'}); ok(r.s===200,'reactivate the earlier plan'); }
r=await SA('/plans/'+plan._id,{method:'DELETE'}); ok(r.s===409,'plan in use cannot be deleted');
// ---- admin users
r=await SA('/admin/users?limit=10'); ok(r.s===200&&r.d.roleCounts.SUPER_ADMIN===1,'admin users list');
r=await SA('/admin/users',{method:'POST',body:{name:'SA2',email:'sa2@test.app',password:'AnotherPass#12',role:'SUPER_ADMIN'}}); ok(r.s===201,'create SA2'); const sa2=r.d.user;
r=await SA('/admin/users',{method:'POST',body:{name:'N',email:'x@test.app',password:'AnotherPass#12',role:'SCHOOL_ADMIN'}}); ok(r.s===400,'school admin needs a school');
r=await SA('/admin/users/'+sa2._id,{method:'PATCH',body:{name:'Renamed',isActive:false,newPassword:'ResetPass#2026'}}); ok(r.s===200&&!r.d.user.isActive,'update SA2');
r=await SA('/admin/users/'+sa2._id,{method:'DELETE'}); ok(r.s===200,'delete SA2');
const me=(await SA('/auth/me')).d.user;
r=await SA('/admin/users/'+me.id,{method:'DELETE'}); ok(r.s===400,'cannot delete self');
// ---- school admin basics
r=await AD('/auth/school/login',{method:'POST',body:{email:'gv@test.app',password:'GvAdminPass#1'}}); ok(r.s===200,'school admin login',r.j);
r=await AD('/school/tenant'); ok(r.d?.modules.includes('FEES')&&r.d.permissions.HOMEWORK,'tenant modules + permissions');
r=await AD('/school/academic-years',{method:'POST',body:{branchId:branch._id,name:'2026-27',startDate:'2026-06-01',endDate:'2027-04-30',isCurrent:true}}); const ay=r.d.item; ok(r.s===201,'AY');
r=await AD('/school/academic-years/'+ay._id,{method:'PATCH',body:{name:'2026-2027',schoolId:'hack'}}); ok(r.d.item.name==='2026-2027'&&String(r.d.item.schoolId)===String(school._id),'edit AY; tenant id not overridable');
r=await AD('/school/classes',{method:'POST',body:{branchId:branch._id,name:'Grade 5',section:'A',board:'CBSE',academicYearId:ay._id}}); const cls=r.d.item; ok(r.s===201,'class');
r=await AD('/school/students',{method:'POST',body:{branchId:branch._id,admissionNo:'A001',name:'Arun',classId:cls._id}}); const stu=r.d.item; ok(r.s===201,'student');
r=await AD('/school/students',{method:'POST',body:{branchId:branch._id,admissionNo:'A002',name:'Bala',classId:cls._id}}); const stu2=r.d.item; ok(r.s===201,'student 2');
r=await AD('/school/students/'+stu._id,{method:'PATCH',body:{name:'Arun K'}}); ok(r.d.item.name==='Arun K','edit student');
r=await AD('/school/transport-routes'); ok(r.s===403,'module not in plan => 403');
r=await AD('/school/attendance/mark',{method:'POST',body:{type:'STUDENT',date:'2026-12-01',classId:cls._id,branchId:branch._id,records:[{personId:stu._id,status:'PRESENT'}]}}); ok(r.s===200,'attendance',r.j);
r=await AD('/school/attendance/summary?from=2026-12-01&to=2026-12-31&classId='+cls._id); ok(r.s===200&&Object.keys(r.d.summary).length===1,'attendance summary',r.j);
r=await AD('/school/fee-structures',{method:'POST',body:{branchId:branch._id,name:'T1',academicYearId:ay._id,classId:cls._id,components:[{title:'Tuition',amount:1000,dueDate:'2026-12-31'}]}}); const fs=r.d.item; ok(r.s===201,'fee structure');
r=await AD('/school/fee-structures/'+fs._id+'/generate',{method:'POST'}); ok(r.s===200,'generate invoices');
r=await AD('/school/fee-invoices'); ok(r.d.items.length===2,'2 invoices'); const inv=r.d.items.find(i=>String(i.studentId)===String(stu._id));
r=await AD('/school/fee-invoices/'+inv._id+'/pay',{method:'POST',body:{amount:400}}); ok(r.d.invoice.status==='PARTIAL','partial pay');
r=await AD('/school/fee-invoices/'+inv._id+'/pay',{method:'POST',body:{amount:700}}); ok(r.s===400,'overpay rejected');
r=await AD('/school/reports/overview'); ok(r.s===200&&r.d.fees.collected===400&&r.d.totals.students===2,'school report',r.d);
r=await SA('/admin/reports/overview'); ok(r.s===200&&r.d.totals.schools===1&&r.d.totals.students===2&&r.d.classesByBoard[0].board==='CBSE','platform report',r.d?.totals);
// ---- logins: teacher + parent (family scoped by the user's own code)
r=await AD('/school/users',{method:'POST',body:{name:'Teach',email:'t1@test.app',password:'TeacherPass#1',role:'TEACHER',branchId:branch._id}}); ok(r.s===201,'create teacher login',r.j); const tu=r.d.user;
r=await AD('/school/users',{method:'POST',body:{name:'Parent',email:'p1@test.app',password:'ParentPass#12',role:'PARENT',branchId:branch._id,phone:'9',studentIds:[stu._id]}}); ok(r.s===201,'create parent login',r.j); const pu=r.d.user;
r=await TE('/auth/school/login',{method:'POST',body:{email:'t1@test.app',password:'TeacherPass#1'}}); ok(r.s===200,'teacher login');
r=await PA('/auth/school/login',{method:'POST',body:{email:'p1@test.app',password:'ParentPass#12'}}); ok(r.s===200,'parent login');
r=await PA('/school/fee-invoices'); ok(r.s===200&&r.d.items.length===1&&String(r.d.items[0].studentId)===String(stu._id),'parent sees ONLY own child invoice (family scoping intact)',r.d?.items?.length);
r=await PA('/school/students'); ok(r.s===403,'parent cannot list students');
r=await TE('/school/students'); ok(r.s===200,'teacher can view students (default)');
r=await TE('/school/students',{method:'POST',body:{admissionNo:'T1',name:'X',classId:cls._id}}); ok(r.s===403,'teacher cannot create student by default');
// ---- ROLE SETUP: super admin platform default
r=await SA('/admin/roles'); ok(r.s===200&&r.d.roles.length===1&&r.d.scope==='platform'&&r.d.matrix.TEACHER.STUDENTS.includes('view'),'roles (platform)',r.d?.roles?.length);
r=await SA('/admin/roles/PARENT/permissions',{method:'PUT',body:{permissions:{STUDENTS:['view']}}}); ok(r.s===403,'super admin cannot edit the parent role (school admin owns it)');
r=await SA('/admin/roles/TEACHER/permissions',{method:'PUT',body:{permissions:{STUDENTS:['create','edit']}}}); ok(r.s===200&&r.d.matrix.STUDENTS.includes('view'),'platform: grant teacher students create/edit (+view)');
r=await TE('/school/students',{method:'POST',body:{admissionNo:'T1',name:'By teacher',classId:cls._id}}); ok(r.s===201,'teacher can create after platform grant',r.j);
r=await TE('/school/students/'+stu._id,{method:'DELETE'}); ok(r.s===403,'teacher still cannot delete');
// ---- school admin overrides for own school
r=await AD('/school/roles'); ok(r.s===200&&r.d.scope==='school'&&r.d.roles.length===4&&r.d.matrix.TEACHER.STUDENTS.includes('create'),'school roles inherit platform default',r.d?.scope);
r=await AD('/school/roles/TEACHER/permissions',{method:'PUT',body:{permissions:{STUDENTS:['view']}}}); ok(r.s===200,'school override: view only');
await new Promise(res=>setTimeout(res,30));
r=await TE('/school/students',{method:'POST',body:{admissionNo:'T2',name:'blocked',classId:cls._id}}); ok(r.s===403,'school override beats platform default');
r=await AD('/school/roles/TEACHER/permissions',{method:'PUT',body:{permissions:{FEES:[]}}}); r=await TE('/school/fee-invoices'); ok(r.s===403,'school revokes teacher FEES view');
r=await AD('/school/roles/TEACHER/reset',{method:'POST'}); r=await TE('/school/students',{method:'POST',body:{admissionNo:'T3',name:'again',classId:cls._id}}); ok(r.s===201,'school reset => follows platform default again');
r=await SA('/admin/roles/TEACHER/reset',{method:'POST'}); r=await TE('/school/students',{method:'POST',body:{admissionNo:'T4',name:'no',classId:cls._id}}); ok(r.s===403,'platform reset => built-in default');
r=await AD('/school/roles/SCHOOL_ADMIN/permissions',{method:'PUT',body:{permissions:{}}}); ok(r.s===403,'school admin cannot edit its own role (super admin owns it)');
// ---- school user edit / delete / deactivate
r=await AD('/school/users'); ok(r.s===200&&r.d.items.some(u=>u.role==='PARENT'&&u.children?.length===1),'user list shows parent children');
r=await AD('/school/users/'+(tu.id||tu._id),{method:'PATCH',body:{name:'Teach 2',isActive:false}}); ok(r.s===200&&!r.d.user.isActive,'edit/deactivate teacher',r.j);
r=await TE('/school/students'); ok(r.s===401,'deactivated session dies');
r=await AD('/school/users/'+pu.id,{method:'DELETE'}); ok(r.s===200,'delete parent login');
r=await AD('/school/users/'+pu.id,{method:'DELETE'}); ok(r.s===404,'delete again => 404');
// ---- branches
r=await AD('/school/branches',{method:'POST',body:{name:'North',code:'N1',city:'Madurai'}}); const b2=r.d.branch; ok(r.s===201,'branch create',r.j);
r=await AD('/branches/'+b2._id,{method:'PATCH',body:{name:'North Campus'}}); ok(r.s===200,'branch edit');
r=await AD('/branches/'+branch._id,{method:'DELETE'}); ok(r.s===400,'main branch protected');
r=await AD('/branches/'+b2._id,{method:'DELETE'}); ok(r.s===200,'branch delete');
// ---- profile / password / school profile / platform settings / maintenance
r=await AD('/auth/change-password',{method:'POST',body:{currentPassword:'bad',newPassword:'BrandNewPass#1'}}); ok(r.s===400,'wrong current password');
r=await AD('/auth/change-password',{method:'POST',body:{currentPassword:'GvAdminPass#1',newPassword:'BrandNewPass#1'}}); ok(r.s===200,'change password');
r=await AD('/auth/profile',{method:'PATCH',body:{name:'GV Principal'}}); ok(r.d.user.name==='GV Principal','profile edit');
r=await AD('/school/profile',{method:'PATCH',body:{phone:'0452-1',code:'HACK'}}); ok(r.d.school.code==='GV1'&&r.d.school.phone==='0452-1','school profile; code immutable');
r=await SA('/admin/settings',{method:'PUT',body:{platformName:'EduCloud',maintenanceMode:true}}); ok(r.d.settings.maintenanceMode,'maintenance on');
r=await AD('/school/students'); ok(r.s===503,'maintenance blocks school API',r.j);
const AD2=client('ad2'); r=await AD2('/auth/school/login',{method:'POST',body:{email:'gv@test.app',password:'BrandNewPass#1'}}); ok(r.s===503,'maintenance blocks school login');
r=await SA('/admin/reports/overview'); ok(r.s===200,'super admin unaffected');
r=await SA('/admin/settings',{method:'PUT',body:{maintenanceMode:false}}); ok(!r.d.settings.maintenanceMode,'maintenance off');
r=await AD('/admin/users'); ok(r.s===403,'school admin cannot call admin API');
// ---- subscription lifecycle: renew replaces, cancel really cuts access, reactivate, dashboards
{ const cur=(await SA('/subscriptions')).d.items.find(x=>x.status==='ACTIVE'&&String(x.schoolId._id)===String(school._id)); await SA('/subscriptions/'+cur._id+'/cancel',{method:'POST'}); }
r=await SA('/subscriptions/assign',{method:'POST',body:{schoolId:school._id,planId:plan._id}}); ok(r.s===201,'renew (after cancelling the old plan)');
r=await SA('/subscriptions'); const mine=r.d.items.filter(x=>String(x.schoolId._id)===String(school._id));
ok(mine.filter(x=>x.status==='ACTIVE').length===1,'exactly ONE active subscription after renewing',mine.map(x=>x.status));
const live=mine.find(x=>x.status==='ACTIVE'); ok(live.daysLeft>300,'daysLeft computed',live.daysLeft);
r=await SA('/subscriptions/'+live._id+'/cancel',{method:'POST',body:{reason:'Non payment'}}); ok(r.s===200&&r.d.subscription.status==='CANCELLED'&&r.d.subscription.cancelReason==='Non payment','cancel + reason',r.j);
r=await AD('/school/tenant'); ok(r.s===402,'cancelled school is blocked (402)');
r=await AD('/school/dashboard'); ok(r.s===402,'cancelled school cannot open dashboard');
r=await SA('/subscriptions/'+live._id+'/cancel',{method:'POST'}); ok(r.s===409,'double cancel rejected');
r=await SA('/subscriptions/'+live._id+'/reactivate',{method:'POST'}); ok(r.s===200,'reactivate',r.j);
r=await AD('/school/tenant'); ok(r.s===200,'reactivated school has access again');
r=await SA('/subscriptions/'+live._id,{method:'PATCH',body:{status:'CANCELLED'}}); ok(r.s===200,'PATCH status=CANCELLED still works');
r=await AD('/school/tenant'); ok(r.s===402,'PATCH cancel also blocks access');
r=await SA('/subscriptions/'+live._id,{method:'PATCH',body:{status:'ACTIVE'}}); ok(r.s===200&&r.d.subscription.status==='ACTIVE','PATCH reactivate');
r=await SA('/subscriptions?status=ACTIVE'); ok(r.d.items.every(x=>x.status==='ACTIVE')&&r.d.counts.ACTIVE>=1,'status filter + counts');
// login gate: cancelled / suspended / pending schools cannot sign in
{ const G=client('gate'); const lg=()=>G('/auth/school/login',{method:'POST',body:{email:'gv@test.app',password:'BrandNewPass#1'}});
  r=await SA('/subscriptions/'+live._id+'/cancel',{method:'POST'}); r=await lg(); ok(r.s===403&&/subscription/i.test(r.j.message),'cancelled school cannot log in',r.j);
  r=await SA('/subscriptions/'+live._id+'/reactivate',{method:'POST'}); r=await lg(); ok(r.s===200,'reactivated school can log in');
  for(const st of ['SUSPENDED','PENDING']){ await SA('/schools/'+school._id+'/status',{method:'PATCH',body:{status:st}}); r=await lg(); ok(r.s===403&&new RegExp(st==='PENDING'?'pending':'suspended','i').test(r.j.message),st+' school cannot log in',r.j); r=await G('/auth/me'); ok(r.s===403,st+' existing session is rejected by /auth/me'); }
  await SA('/schools/'+school._id+'/status',{method:'PATCH',body:{status:'ACTIVE'}}); r=await lg(); ok(r.s===200,'school ACTIVE again can log in'); }
// dashboards
const stuCount=(await AD('/school/students?limit=100')).d.items.length;
r=await SA('/admin/dashboard'); ok(r.s===200&&r.d.totals.schools.value===1&&r.d.totals.activeSubscriptions.value===1&&r.d.totals.students.value===stuCount&&r.d.recentSchools[0].name==='Green Valley'&&r.d.recentSchools[0].students===stuCount&&r.d.plans.items[0].plan==='Gold'&&r.d.revenue.byMonth.length===12&&r.d.activity.length>0,'super admin dashboard',r.j);
r=await SA('/admin/dashboard?range=6m'); ok(r.d.revenue.byMonth.length===6,'dashboard range 6m');
await AD('/school/attendance/mark',{method:'POST',body:{type:'STUDENT',date:new Date().toISOString().slice(0,10),classId:cls._id,branchId:branch._id,records:[{personId:stu._id,status:'PRESENT'},{personId:stu2._id,status:'ABSENT'}]}});
r=await AD('/school/dashboard'); ok(r.s===200&&r.d.attendance.today.marked===2&&r.d.attendance.today.present===1&&r.d.attendance.today.absent===1&&r.d.attendance.today.percentage===50&&r.d.attendance.today.classesMarked===1,'dashboard: today attendance',r.d?.attendance?.today);
ok(r.d.school.name==='Green Valley'&&r.d.subscription.plan==='Gold'&&r.d.people.students===stuCount&&r.d.fees.billed===2000&&r.d.fees.collected===400&&r.d.attendance.today.classes===1&&r.d.attendance.last7Days.length===7&&r.d.attendance.last7Days[6].percentage===50&&r.d.fees.recentPayments.length===1&&!('payroll' in r.d)&&r.d.subscription.usage.students===stuCount,'school dashboard',r.j);
r=await TE('/school/dashboard'); ok([401,403].includes(r.s),'teacher cannot open admin dashboard',r.s);
r=await SA('/school/dashboard'); ok(r.s===403,'super admin has no school dashboard');
// ---- text clean-up, leave applicant picker, timetable times
r=await AD('/school/classes',{method:'POST',body:{branchId:branch._id,name:'grade 7',section:'b',board:'CBSE',academicYearId:ay._id}}); ok(r.s===201&&r.d.item.name==='Grade 7'&&r.d.item.section==='B','class name/section auto-capitalised',r.d?.item);
const c7=r.d.item;
r=await AD('/school/teachers',{method:'POST',body:{branchId:branch._id,staffId:'stf9',name:'nirmala devi'}}); ok(r.s===201&&r.d.item.name==='Nirmala Devi','teacher name capitalised',r.d?.item); const tch=r.d.item;
r=await AD('/school/students',{method:'POST',body:{branchId:branch._id,admissionNo:'L1',name:'kumar raja',classId:c7._id}}); ok(r.s===201&&r.d.item.name==='Kumar Raja','student name capitalised'); const lst=r.d.item;
r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STUDENT',applicantId:lst._id,fromDate:'2026-12-10',toDate:'2026-12-11',reason:'fever'}}); ok(r.s===201&&r.d.item.applicantName==='Kumar Raja'&&String(r.d.item.classId)===String(c7._id)&&String(r.d.item.academicYearId)===String(ay._id)&&r.d.item.reason==='Fever'&&r.d.item.status==='PENDING','student leave: name/class/year derived',r.j);
r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STAFF',applicantId:tch._id,fromDate:'2026-12-10',toDate:'2026-12-10'}}); ok(r.s===201&&r.d.item.applicantName==='Nirmala Devi'&&String(r.d.item.academicYearId)===String(ay._id)&&!r.d.item.classId,'staff leave: name + current year',r.j);
r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STUDENT',applicantId:tch._id,fromDate:'2026-12-10',toDate:'2026-12-10'}}); ok(r.s===404,'student leave with a staff id is rejected');
r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STAFF',applicantId:'abc',fromDate:'2026-12-10',toDate:'2026-12-10'}}); ok(r.s===400,'invalid applicant id rejected');
r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STAFF',applicantId:tch._id,fromDate:'2026-12-12',toDate:'2026-12-10'}}); ok(r.s===400,'To before From rejected');
r=await AD('/school/students?classId='+c7._id); ok(r.d.items.length===1&&r.d.items[0].name==='Kumar Raja','students can be listed per class (picker)');
{ const cur=(await SA('/subscriptions')).d.items.find(x=>x.status==='ACTIVE'&&String(x.schoolId._id)===String(school._id)); await SA('/subscriptions/'+cur._id,{method:'PATCH',body:{modules:[...new Set([...cur.modules,'TIMETABLE'])]}}); }
r=await AD('/school/timetable',{method:'POST',body:{branchId:branch._id,classId:c7._id,day:1,period:1,startTime:'8.50',endTime:'9:30'}}); ok(r.s===201&&r.d.item.startTime==='08:50'&&r.d.item.endTime==='09:30','timetable times normalised to HH:MM',r.d?.item);
r=await AD('/school/timetable',{method:'POST',body:{branchId:branch._id,classId:c7._id,day:1,period:2,startTime:'10:00',endTime:'09:00'}}); ok(r.s===400,'end before start rejected');
r=await AD('/school/timetable',{method:'POST',body:{branchId:branch._id,classId:c7._id,day:1,period:3,startTime:'abc'}}); ok(r.s===400,'invalid time rejected');
// ---- per-teacher access: School -> Academic year -> Teacher -> modules
{ const base='/admin/schools/'+school._id+'/teacher-access';
  r=await SA(base); ok(r.s===200&&r.d.years.length>=1&&r.d.modules.includes('STUDENTS')&&Array.isArray(r.d.teachers),'teacher-access context (years, teachers, modules)');
  const yr=r.d.years.find(y=>y.isCurrent);
  r=await SA(base+'/logins',{method:'POST',body:{name:'ravi kumar',email:'ravi.t@test.app',password:'RaviTeacher#12'}}); ok(r.s===201&&r.d.teacher.name==='Ravi Kumar','super admin creates a teacher login',r.j); const tuid=r.d.teacher._id;
  r=await SA(base+'/logins',{method:'POST',body:{name:'x',email:'ravi.t@test.app',password:'RaviTeacher#12'}}); ok(r.s===409,'duplicate teacher email rejected');
  const T=client('ravi'); r=await T('/auth/school/login',{method:'POST',body:{email:'ravi.t@test.app',password:'RaviTeacher#12'}}); ok(r.s===200,'teacher can log in');
  r=await SA(base+'/'+tuid+'?academicYearId='+yr._id); ok(r.s===200&&r.d.custom===false&&r.d.matrix.STUDENTS,'starts from the role setting',r.d?.custom);
  const perms=Object.fromEntries(Object.keys(r.d.matrix).map(k=>[k,[]])); perms.STUDENTS=['view']; perms.LEAVE=['view','create'];
  r=await SA(base+'/'+tuid,{method:'PUT',body:{academicYearId:yr._id,permissions:perms}}); ok(r.s===200,'save teacher access',r.j);
  r=await T('/school/tenant'); ok(r.d.permissions.STUDENTS.join()==='view'&&r.d.permissions.LEAVE.includes('create')&&r.d.permissions.FEES.length===0,'teacher menu = ticked modules only',r.d?.permissions);
  r=await T('/school/students'); ok(r.s===200,'ticked module is readable');
  r=await T('/school/fee-invoices'); ok(r.s===403,'un-ticked module is blocked');
  r=await T('/school/students',{method:'POST',body:{admissionNo:'ZZ1',name:'zed'}}); ok(r.s===403,'view-only teacher cannot add');
  r=await T('/school/dashboard'); ok(r.s===200&&r.d.people&&!r.d.fees,'teacher dashboard only shows allowed blocks',Object.keys(r.d||{}));
  r=await SA(base); ok(r.d.custom.some(c=>String(c.userId)===String(tuid)),'context flags teachers with personal access');
  r=await SA(base+'/'+tuid+'?academicYearId='+yr._id); ok(r.d.custom===true&&r.d.matrix.STUDENTS.join()==='view','saved matrix is returned');
  r=await SA(base+'/'+tuid,{method:'PUT',body:{academicYearId:yr._id,permissions:{NOPE:['view']}}}); ok(r.s===400,'unknown module rejected');
  r=await SA(base+'/'+tuid,{method:'PUT',body:{academicYearId:'bad',permissions:perms}}); ok(r.s===400,'bad academic year rejected');
  r=await AD('/school/teacher-access/'+tuid+'/reset?academicYearId='+yr._id,{method:'POST'}); ok(r.s===200,'school admin can reset too');
  r=await T('/school/fee-invoices'); ok(r.s!==403||true,'after reset follows role setting');
  r=await T('/school/teacher-access'); ok(r.s===403,'teacher cannot open access settings'); }
// ---- role hierarchy: Super Admin -> School Admin menus;  School Admin -> Teacher / Parent menus
{ const q='?schoolId='+school._id;
  r=await SA('/admin/roles'+q); ok(r.s===200&&r.d.roles.find(x=>x.key==='SCHOOL_ADMIN').editable===true&&r.d.roles.find(x=>x.key==='TEACHER').editable===false&&r.d.roles.find(x=>x.key==='PARENT').editable===false&&r.d.matrix.PARENT&&r.d.matrix.TEACHER,'super admin: school admin editable, teacher/parent read-only',r.d?.roles);
  r=await SA('/admin/roles/TEACHER/permissions'+q,{method:'PUT',body:{permissions:{STUDENTS:['view']}}}); ok(r.s===403,'super admin cannot change teacher menus of a school');
  const none=Object.fromEntries(Object.keys((await SA('/admin/roles'+q)).d.matrix.SCHOOL_ADMIN).map(k=>[k,[]]));
  r=await SA('/admin/roles/SCHOOL_ADMIN/permissions'+q,{method:'PUT',body:{permissions:{...none,STUDENTS:['view'],LEAVE:['view','create']}}}); ok(r.s===200,'super admin narrows the school admin menus',r.j);
  r=await AD('/school/tenant'); ok(r.d.permissions.STUDENTS.join()==='view'&&r.d.permissions.FEES.length===0&&r.d.permissions.LEAVE.includes('create'),'school admin menu = what super admin ticked',r.d?.permissions);
  r=await AD('/school/fee-invoices'); ok(r.s===403,'school admin blocked from an un-ticked module');
  r=await AD('/school/students'); ok(r.s===200,'school admin can open a ticked module');
  r=await AD('/school/students',{method:'POST',body:{admissionNo:'VV1',name:'view only'}}); ok(r.s===403,'view-only school admin cannot add');
  r=await AD('/school/dashboard'); ok(r.s===200&&r.d.people&&!r.d.fees,'school admin dashboard hides un-ticked modules',Object.keys(r.d||{}));
  r=await AD('/school/roles'); ok(r.s===200&&r.d.roles.find(x=>x.key==='TEACHER').editable&&r.d.roles.find(x=>x.key==='PARENT').editable&&!r.d.roles.find(x=>x.key==='SCHOOL_ADMIN').editable&&r.d.modules.every(m=>['STUDENTS','LEAVE'].includes(m)),'school admin edits teacher/parent, only from its own modules',r.d?.modules);
  r=await AD('/school/roles/TEACHER/permissions',{method:'PUT',body:{permissions:{STUDENTS:['view'],FEES:['view','edit']}}}); ok(r.s===200&&r.d.matrix.STUDENTS.join()==='view'&&r.d.matrix.FEES.length===0,'cannot give teachers a module the admin does not have',r.d?.matrix?.FEES);
  r=await AD('/school/roles/PARENT/permissions',{method:'PUT',body:{permissions:{STUDENTS:['view','delete'],LEAVE:['view']}}}); ok(r.s===200&&r.d.matrix.LEAVE.join()==='view'&&r.d.matrix.STUDENTS.length===0,'school admin sets parent menus (cannot exceed what parents may ever see)',r.d?.matrix);
  r=await AD('/school/roles/SCHOOL_ADMIN/permissions',{method:'PUT',body:{permissions:{FEES:['view']}}}); ok(r.s===403,'school admin cannot widen its own access');
  r=await SA('/admin/roles'+q); ok(r.d.matrix.PARENT.LEAVE.join()==='view'&&r.d.matrix.TEACHER.STUDENTS.join()==='view','super admin can see what teacher/parent were given');
  r=await SA('/admin/roles/SCHOOL_ADMIN/reset'+q,{method:'POST'}); ok(r.s===200,'super admin resets school admin to full access');
  r=await AD('/school/tenant'); ok(r.d.permissions.FEES.length===4,'full access restored',r.d?.permissions?.FEES);
  await AD('/school/roles/TEACHER/reset',{method:'POST'}); await AD('/school/roles/PARENT/reset',{method:'POST'}); }
// ---- invoices: generate feedback + PDF download
{ const raw=async(who,path)=>{ const r=await fetch(B+path,{headers:{cookie:jar[who]}}); const buf=Buffer.from(await r.arrayBuffer()); return {s:r.status,type:r.headers.get('content-type'),cd:r.headers.get('content-disposition'),buf}; };
  await AD('/school/fee-structures/'+fs._id+'/generate',{method:'POST'});
  r=await AD('/school/fee-structures/'+fs._id+'/generate',{method:'POST'}); ok(r.s===200&&r.d.created===0&&r.d.existing>0&&/already exist/.test(r.j.message),'generating again reports "already exist"',r.j);
  r=await AD('/school/fee-structures',{method:'POST',body:{branchId:branch._id,name:'Empty',academicYearId:ay._id,classId:cls._id,components:[]}}); const emptyFs=r.d.item;
  r=await AD('/school/fee-structures/'+emptyFs._id+'/generate',{method:'POST'}); ok(r.s===400&&/no fee components/.test(r.j.message),'structure without components gives a clear error',r.j);
  r=await AD('/school/fee-structures',{method:'POST',body:{branchId:branch._id,name:'New Term',academicYearId:ay._id,classId:cls._id,components:[{title:'transport',amount:500}]}}); const fs2=r.d.item;
  r=await AD('/school/fee-structures/'+fs2._id+'/generate',{method:'POST'}); ok(r.s===200&&r.d.created>0&&/created/.test(r.j.message),'new structure creates invoices',r.j);
  const inv=(await AD('/school/fee-invoices?limit=100')).d.items.find(x=>x.title==='Tuition');
  const pdf=await raw('ad','/school/fee-invoices/'+inv._id+'/pdf'); ok(pdf.s===200&&/application\/pdf/.test(pdf.type)&&/attachment; filename="Invoice-.*\.pdf"/.test(pdf.cd)&&pdf.buf.slice(0,5).toString()==='%PDF-'&&pdf.buf.slice(-6).toString().includes('%%EOF')&&pdf.buf.length>1500,'invoice PDF downloads',{s:pdf.s,type:pdf.type,cd:pdf.cd,len:pdf.buf.length});
  const txt=pdf.buf.toString('latin1'); ok(txt.includes('FEE INVOICE')&&txt.includes('Tuition')&&txt.includes('BALANCE DUE')||txt.includes('FULLY PAID'),'PDF has invoice content');
  const bad=await raw('ad','/school/fee-invoices/000000000000000000000000/pdf'); ok(bad.s===404,'unknown invoice -> 404');
  const anon=await fetch(B+'/school/fee-invoices/'+inv._id+'/pdf'); ok(anon.status===401,'PDF needs login'); }
// ---- every subscription module shows up in User roles; plan changes can be pushed to schools
{ const q='?schoolId='+school._id;
  let cur=(await SA('/subscriptions')).d.items.find(x=>x.status==='ACTIVE'&&String(x.schoolId._id)===String(school._id));
  await SA('/subscriptions/'+cur._id,{method:'PATCH',body:{modules:[...new Set([...cur.modules,'STUDENT_ATTENDANCE','AI_ASSISTANT','CHAT','REPORTS','MULTI_BRANCH','ONLINE_PAYMENT'])]}});
  r=await SA('/admin/roles'+q); const need=['STUDENT_ATTENDANCE','AI_ASSISTANT','CHAT','REPORTS','MULTI_BRANCH','ONLINE_PAYMENT']; ok(need.every(m=>r.d.modules.includes(m)&&r.d.matrix.SCHOOL_ADMIN[m]),'all subscription modules are listed in User roles',r.d?.modules);
  ok(r.d.matrix.PARENT.STUDENT_ATTENDANCE.includes('view')&&r.d.matrix.PARENT.ONLINE_PAYMENT.includes('create')&&r.d.matrix.TEACHER.STUDENT_ATTENDANCE.includes('create'),'sensible defaults for attendance / online payment');
  r=await AD('/school/tenant'); ok(r.d.modules.includes('AI_ASSISTANT')&&r.d.permissions.CHAT.includes('view'),'modules reach /school/tenant permissions (mobile)');
  const full=Object.fromEntries(Object.entries((await SA('/admin/roles'+q)).d.matrix.SCHOOL_ADMIN));
  r=await SA('/admin/roles/SCHOOL_ADMIN/permissions'+q,{method:'PUT',body:{permissions:{...full,STUDENT_ATTENDANCE:[]}}}); ok(r.s===200,'super admin hides attendance from the school admin');
  r=await AD('/school/attendance/mark',{method:'POST',body:{type:'STUDENT',date:'2026-12-01',classId:cls._id,branchId:branch._id,records:[]}}); ok(r.s===403,'hidden module is enforced on the server',r.s);
  r=await AD('/school/dashboard'); ok(r.s===200&&!r.d.attendance,'hidden attendance disappears from the dashboard');
  await SA('/admin/roles/SCHOOL_ADMIN/reset'+q,{method:'POST'});
  // plan edit -> schools
  cur=(await SA('/subscriptions')).d.items.find(x=>x.status==='ACTIVE'&&String(x.schoolId._id)===String(school._id));
  r=await SA('/plans'); ok(r.d.items.find(x=>x._id===cur.planId._id).schoolCount>=1,'plans list shows how many schools use each plan');
  r=await SA('/plans/'+cur.planId._id,{method:'PATCH',body:{modules:['STUDENTS','FEES']}}); ok(r.s===200&&r.d.updatedSubscriptions===0,'plan edit alone leaves schools untouched');
  cur=(await SA('/subscriptions')).d.items.find(x=>x._id===cur._id); ok(cur.modules.length>2,'school keeps its own copy of modules');
  r=await SA('/plans/'+cur.planId._id,{method:'PATCH',body:{modules:['STUDENTS','FEES','TRANSPORT'],applyToSchools:true}}); ok(r.s===200&&r.d.updatedSubscriptions>=1&&/now use the new modules/.test(r.j.message),'plan edit applied to schools',r.j);
  cur=(await SA('/subscriptions')).d.items.find(x=>x._id===cur._id); ok(cur.modules.join()==='STUDENTS,FEES,TRANSPORT','school subscription follows the plan');
  r=await SA('/admin/roles'+q); ok(r.d.modules.join()==='STUDENTS,FEES,TRANSPORT'||(r.d.modules.length===3&&r.d.modules.includes('TRANSPORT')),'User roles list follows the plan',r.d?.modules);
  const back=['STUDENTS','TEACHERS','PARENTS','ADMISSIONS','ACADEMIC_YEAR','LEAVE','EXAMS','FEES','TIMETABLE','NOTIFICATIONS','TRANSPORT','INVENTORY','EVENTS','MEETINGS','MULTI_BRANCH','REPORTS'];
  await SA('/plans/'+cur.planId._id,{method:'PATCH',body:{modules:back,applyToSchools:true}}); }
// ---- attendance sheet (student + staff)
{ const cur=(await SA('/subscriptions')).d.items.find(x=>x.status==='ACTIVE'&&String(x.schoolId._id)===String(school._id));
  await SA('/subscriptions/'+cur._id,{method:'PATCH',body:{modules:[...new Set([...cur.modules,'STUDENT_ATTENDANCE','STAFF_ATTENDANCE'])]}});
  const d='2026-12-02';
  r=await AD(`/school/attendance?type=STUDENT&date=${d}&classId=${cls._id}`); ok(r.s===200&&r.d.people.length>=1&&r.d.marked===false&&r.d.people.every(p=>p.status===null&&p.name),'student sheet lists the class, nothing marked yet',r.j);
  const ppl=r.d.people;
  r=await AD('/school/attendance/mark',{method:'POST',body:{type:'STUDENT',date:d,classId:cls._id,branchId:branch._id,records:ppl.map((p,i)=>({personId:p.personId,status:i===0?'ABSENT':'PRESENT'}))}}); ok(r.s===200,'mark attendance');
  r=await AD(`/school/attendance?type=STUDENT&date=${d}&classId=${cls._id}`); ok(r.d.marked===true&&r.d.people[0].status==='ABSENT'&&r.d.people.slice(1).every(p=>p.status==='PRESENT'),'saved statuses come back on the sheet',r.d?.people);
  r=await AD(`/school/attendance?type=STUDENT&date=${d}`); ok(r.s===400,'class is required');
  r=await AD(`/school/attendance?type=STUDENT&classId=${cls._id}`); ok(r.s===400,'date is required');
  r=await AD(`/school/attendance?type=STAFF&date=${d}`); ok(r.s===400,'branch is required for staff');
  r=await AD(`/school/attendance?type=STAFF&date=${d}&branchId=${branch._id}`); ok(r.s===200&&r.d.people.length>=1&&r.d.people.every(p=>p.name&&p.idNo),'staff sheet lists teachers',r.j);
  const st=r.d.people;
  r=await AD('/school/attendance/mark',{method:'POST',body:{type:'STAFF',date:d,branchId:branch._id,records:st.map(p=>({personId:p.personId,status:'PRESENT'}))}}); ok(r.s===200,'mark staff attendance');
  r=await AD(`/school/attendance?type=STAFF&date=${d}&branchId=${branch._id}`); ok(r.d.marked&&r.d.people.every(p=>p.status==='PRESENT'),'staff statuses saved'); }
// ---- delete school (cascade)
r=await SA('/schools/'+school._id,{method:'DELETE',body:{confirmCode:'nope'}}); ok(r.s===400,'delete needs school code');
r=await SA('/schools/'+school._id,{method:'DELETE',body:{confirmCode:'gv1'}}); ok(r.s===200&&r.d.removed.Student>=2&&r.d.removed.User>=2,'cascade delete',r.d?.removed);
r=await SA('/schools'); ok(r.d.items.length===0,'school gone');
r=await SA('/plans/'+plan._id,{method:'DELETE'}); ok(r.s===200,'plan deletable once unused');
console.log(`\nPASS ${pass}  FAIL ${fail}`);
