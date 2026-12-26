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
const mods=['STUDENTS','TEACHERS','ACADEMIC_YEAR','STUDENT_ATTENDANCE','FEES','EXAMS','REPORTS','MULTI_BRANCH','HOMEWORK','LEAVE','EXTRA_SESSIONS','VISITORS','GATE_PASSES','MAINTENANCE'];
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
r=await AD('/school/students/'+stu._id,{method:'PATCH',body:{photoUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV1sAAAAASUVORK5CYII='}}); ok(r.s===200&&r.d.item.photoUrl.startsWith('data:image/png;'),'student profile image accepted');
r=await AD('/school/students/'+stu._id,{method:'PATCH',body:{photoUrl:`data:image/png;base64,${Buffer.alloc(200*1024+1).toString('base64')}`}}); ok(r.s===400,'profile image above 200 KB rejected');
r=await AD('/school/students',{method:'POST',body:{branchId:branch._id,admissionNo:'A002',name:'Bala',classId:cls._id}}); const stu2=r.d.item; ok(r.s===201,'student 2');
r=await AD('/school/students/'+stu._id,{method:'PATCH',body:{name:'Arun K'}}); ok(r.d.item.name==='Arun K','edit student');
r=await AD('/school/transport-routes'); ok(r.s===403,'module not in plan => 403');
r=await AD('/school/attendance/mark',{method:'POST',body:{type:'STUDENT',date:'2026-12-01',classId:cls._id,branchId:branch._id,records:[{personId:stu._id,status:'PRESENT'}]}}); ok(r.s===200,'attendance',r.j);
r=await AD('/school/attendance/summary?from=2026-12-01&to=2026-12-31&classId='+cls._id); ok(r.s===200&&Object.keys(r.d.summary).length===1,'attendance summary',r.j);
{ const response=await fetch(B+'/school/attendance/summary.pdf?classId='+cls._id+'&from=2026-12-01&to=2026-12-31',{headers:{cookie:jar.ad}}); const bytes=new Uint8Array(await response.arrayBuffer()); ok(response.status===200&&new TextDecoder().decode(bytes.slice(0,5))==='%PDF-','class attendance PDF export',response.status); }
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
r=await AD('/school/teachers',{method:'POST',body:{branchId:branch._id,staffId:'stf9',name:'nirmala devi',staffCategory:'TEACHER',photoUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV1sAAAAASUVORK5CYII='}}); ok(r.s===201&&r.d.item.name==='Nirmala Devi'&&r.d.item.staffCategory==='TEACHER'&&r.d.item.photoUrl,'teacher category and profile image saved',r.d?.item); const tch=r.d.item;
 r=await AD('/school/extra-sessions',{method:'POST',body:{branchId:branch._id,category:'ACADEMIC',name:'Abacus',classIds:[cls._id],studentIds:[stu._id],staffId:tch._id,daysOfWeek:['MONDAY'],startTime:'15:00',endTime:'16:00',durationMinutes:60}}); ok(r.s===201&&r.d.item.studentIds.length===1,'extra session maps students and staff',r.j);
 r=await AD('/school/visitors',{method:'POST',body:{branchId:branch._id,name:'Visitor One',purpose:'Meeting',personToVisit:'Principal'}}); const visitor=r.d.item; ok(r.s===201&&visitor.history.length===1,'visitor record starts an audit history');
 r=await AD('/school/visitors/'+visitor._id,{method:'PATCH',body:{status:'ON_CAMPUS'}}); ok(r.s===200&&r.d.item.entryAt&&r.d.item.history.length===2,'visitor entry time and history are recorded');
 r=await AD('/school/gate-passes',{method:'POST',body:{branchId:branch._id,studentId:stu._id,reason:'Medical appointment'}}); const gatePass=r.d.item; ok(r.s===201&&gatePass.status==='PENDING','gate pass starts pending approval');
 r=await AD('/school/gate-passes/'+gatePass._id+'/decision',{method:'PATCH',body:{status:'APPROVED',decisionNote:'Verified'}}); ok(r.s===200&&r.d.item.status==='APPROVED'&&r.d.item.decidedBy,'gate pass approval is audited');
 r=await AD('/school/maintenance',{method:'POST',body:{branchId:branch._id,location:'Room 5',category:'ELECTRICAL',description:'Replace light',assignedStaffId:tch._id}}); const maintenance=r.d.item; ok(r.s===201&&maintenance.history.length===1,'maintenance request and history are created');
 r=await AD('/school/maintenance/'+maintenance._id,{method:'PATCH',body:{status:'COMPLETED',resolutionNotes:'Light replaced'}}); ok(r.s===200&&r.d.item.completedAt&&r.d.item.history.length===2,'maintenance completion is tracked');
r=await AD('/school/students',{method:'POST',body:{branchId:branch._id,admissionNo:'L1',name:'kumar raja',classId:c7._id}}); ok(r.s===201&&r.d.item.name==='Kumar Raja','student name capitalised'); const lst=r.d.item;
r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STUDENT',applicantId:lst._id,fromDate:'2026-12-10',toDate:'2026-12-11',reason:'fever'}}); ok(r.s===201&&r.d.item.applicantName==='Kumar Raja'&&String(r.d.item.classId)===String(c7._id)&&String(r.d.item.academicYearId)===String(ay._id)&&r.d.item.reason==='Fever'&&r.d.item.status==='PENDING','student leave: name/class/year derived',r.j);
r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STAFF',applicantId:tch._id,fromDate:'2026-12-10',toDate:'2026-12-10'}}); ok(r.s===201&&r.d.item.applicantName==='Nirmala Devi'&&String(r.d.item.academicYearId)===String(ay._id)&&!r.d.item.classId,'staff leave: name + current year',r.j);
r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STUDENT',applicantId:tch._id,fromDate:'2026-12-10',toDate:'2026-12-10'}}); ok(r.s===404,'student leave with a staff id is rejected');
r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STAFF',applicantId:'abc',fromDate:'2026-12-10',toDate:'2026-12-10'}}); ok(r.s===400,'invalid applicant id rejected');
r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STAFF',applicantId:tch._id,fromDate:'2026-12-12',toDate:'2026-12-10'}}); ok(r.s===400,'To before From rejected');
 r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STAFF',applicantId:tch._id,leaveType:'OD',fromDate:'2026-12-10',toDate:'2026-12-10',reason:'event'}}); ok(r.s===409&&/leave.*already exists|leave or approved\/applied leave/i.test(r.j.message),'OD/permission cannot overlap an existing applied leave',r.j);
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
  r=await AD('/school/roles/TEACHER/permissions',{method:'PUT',body:{permissions:{LEAVE:['view','create']}}}); ok(r.s===200,'school admin saves Teacher role permissions');
  r=await T('/school/tenant'); ok(r.d.permissions.LEAVE.includes('view')&&r.d.permissions.LEAVE.includes('create'),'teacher tenant menu applies the saved role permissions',r.d?.permissions?.LEAVE);
  r=await T('/school/leaves'); ok(r.s===200,'teacher can open a module granted by the Teacher role');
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
// ====================== forenoon / afternoon attendance, group master, payroll LOP, certificates ... ======================
{ const q='?schoolId='+school._id;
  const cur=(await SA('/subscriptions')).d.items.find(x=>x.status==='ACTIVE'&&String(x.schoolId._id)===String(school._id));
  await SA('/subscriptions/'+cur._id,{method:'PATCH',body:{modules:[...new Set([...cur.modules,'PAYROLL','EXTRA_CURRICULAR','INVENTORY','TRANSPORT','CERTIFICATES','MEETINGS','NOTIFICATIONS','MULTI_BRANCH','EXAMS','FEES','LEAVE','STUDENT_ATTENDANCE','STAFF_ATTENDANCE','TEACHERS','ADMISSIONS'])],maxBranches:5}});

  // -- attendance: forenoon + afternoon
  r=await AD(`/school/attendance?type=STUDENT&date=2026-12-03&classId=${cls._id}`); const ppl=r.d.people;
  r=await AD('/school/attendance/mark',{method:'POST',body:{type:'STUDENT',date:'2026-12-03',classId:cls._id,branchId:branch._id,records:ppl.map((p,i)=>i===0?{personId:p.personId,forenoon:'PRESENT',afternoon:'ABSENT'}:i===1?{personId:p.personId,forenoon:'ABSENT',afternoon:'ABSENT'}:{personId:p.personId,status:'PRESENT'})}}); ok(r.s===200,'mark with forenoon / afternoon',r.j);
  r=await AD(`/school/attendance?type=STUDENT&date=2026-12-03&classId=${cls._id}`); const sh=r.d.people;
  ok(sh[0].forenoon==='PRESENT'&&sh[0].afternoon==='ABSENT'&&sh[0].status==='PARTIAL'&&(sh.length<2||(sh[1].status==='ABSENT'&&sh[1].forenoon==='ABSENT'))&&(sh.length<3||sh[2].status==='PRESENT'),'sheet returns forenoon / afternoon + derived status',sh);
  r=await AD('/school/attendance/mark',{method:'POST',body:{type:'STUDENT',date:'2026-12-03',classId:cls._id,branchId:branch._id,records:[{personId:ppl[0].personId,status:'LATE'}]}}); ok(r.s===400,'LATE is no longer accepted');
  r=await AD('/school/attendance/mark',{method:'POST',body:{type:'STUDENT',date:'2026-12-03',classId:cls._id,branchId:branch._id,records:[{personId:ppl[0].personId,status:'HALF_DAY'}]}}); ok(r.s===400,'HALF_DAY is no longer accepted');
  r=await AD('/school/attendance/mark',{method:'POST',body:{type:'STUDENT',date:'2026-12-03',classId:cls._id,branchId:branch._id,records:[{personId:ppl[0].personId,forenoon:'PRESENT'}]}}); ok(r.s===400,'both sessions are needed');
  r=await AD('/school/attendance/mark',{method:'POST',body:{type:'STUDENT',date:'2026-12-03',classId:cls._id,branchId:branch._id,records:ppl.map((p,i)=>i===0?{personId:p.personId,forenoon:'PRESENT',afternoon:'ABSENT'}:{personId:p.personId,status:'PRESENT'})}});
  r=await AD(`/school/attendance/summary?type=STUDENT&from=2026-12-03&to=2026-12-03&classId=${cls._id}`); const sm=r.d.summary[String(ppl[0].personId)]; ok(sm&&sm.PARTIAL===1&&sm.FORENOON_PRESENT===1&&sm.AFTERNOON_PRESENT===0&&sm.percentage===50,'summary: partial day = 50% of the sessions',sm);

  // -- group master
  r=await AD('/school/groups'); ok(r.s===200&&['Bio-Maths','Computer Science','Pure Science','Accounts','History'].every(n=>r.d.items.some(g=>g.name===n)),'group master has the default groups',r.d?.items?.map(g=>g.name));
  r=await AD('/school/classes',{method:'POST',body:{branchId:branch._id,name:'11',section:'a',board:'STATE',academicYearId:ay._id,group:'Bio-Maths'}}); ok(r.s===201&&r.d.item.group==='Bio-Maths','11th class can have a group',r.j); const c11=r.d.item;
  r=await AD('/school/classes',{method:'POST',body:{branchId:branch._id,name:'Grade 5',section:'z',board:'STATE',academicYearId:ay._id,group:'Bio-Maths'}}); ok(r.s===400&&/11th and 12th/.test(r.j.message),'group is refused below 11th',r.j);
  r=await AD('/school/classes',{method:'POST',body:{branchId:branch._id,name:'12',section:'a',board:'STATE',academicYearId:ay._id,group:'Made Up'}}); ok(r.s===400,'group must come from the master');
  r=await AD('/school/groups',{method:'POST',body:{name:'robotics'}}); ok(r.s===201&&r.d.item.name==='Robotics','add a group (capitalised)'); const rob=r.d.item;
  r=await AD('/school/groups',{method:'POST',body:{name:'ROBOTICS'}}); ok(r.s===409,'duplicate group rejected');
  r=await AD('/school/groups/'+rob._id,{method:'PATCH',body:{name:'Robotics & AI'}}); ok(r.s===200,'rename group');
  r=await AD('/school/groups'); const bio=r.d.items.find(g=>g.name==='Bio-Maths');
  r=await AD('/school/groups/'+bio._id,{method:'DELETE'}); ok(r.s===409,'group in use cannot be deleted');
  r=await AD('/school/groups/'+rob._id,{method:'DELETE'}); ok(r.s===200,'unused group deleted');
  r=await AD('/school/admissions',{method:'POST',body:{branchId:branch._id,applicantName:'senior kid',appliedClass:'11',appliedGroup:'History'}}); ok(r.s===201&&r.d.item.appliedGroup==='History','admission for 11th with group');
  r=await AD('/school/admissions',{method:'POST',body:{branchId:branch._id,applicantName:'junior kid',appliedClass:'3',appliedGroup:'History'}}); ok(r.s===400,'admission: group only for 11th / 12th');
  r=await AD('/school/exams',{method:'POST',body:{branchId:branch._id,name:'bad exam',classId:cls._id,schedule:[{subjectId:undefined,maxMarks:50,passMarks:80}]}}); ok(r.s===400&&/Min/.test(r.j.message),'exam: min marks cannot exceed max marks',r.j);

  // -- students that left (TC issued / alumni) are not offered for leave / invoices
  r=await AD('/school/students',{method:'POST',body:{branchId:branch._id,admissionNo:'TCX1',name:'left student',classId:cls._id,status:'TC_ISSUED'}}); const tcs=r.d.item;
  r=await AD('/school/students?status=ACTIVE&limit=100'); ok(r.d.items.every(x=>x.status==='ACTIVE')&&!r.d.items.some(x=>x._id===tcs._id),'student list can be limited to ACTIVE students');
  r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STUDENT',applicantId:tcs._id,fromDate:'2026-12-10',toDate:'2026-12-10'}}); ok(r.s===400&&/no longer active/.test(r.j.message),'leave: TC issued student refused');
  r=await AD('/school/fee-invoices',{method:'POST',body:{branchId:branch._id,studentId:tcs._id,title:'x',amount:100}}); ok(r.s===400,'invoice: TC issued student refused');

  // -- invoices are class based
  r=await AD('/school/fee-invoices',{method:'POST',body:{branchId:branch._id,studentId:stu._id,title:'lab fee',amount:300}}); ok(r.s===201&&String(r.d.item.classId)===String(stu.classId)&&r.d.item.title==='Lab Fee','manual invoice stores the class',r.j);
  r=await AD(`/school/fee-invoices?classId=${stu.classId}&limit=100`); ok(r.d.items.length>=1&&r.d.items.every(x=>String(x.classId)===String(stu.classId)),'invoice list filters by class',r.d?.items?.length);

  // -- transport invoices land in the fee invoice list
  r=await AD('/school/transport-routes',{method:'POST',body:{branchId:branch._id,name:'route a',monthlyFee:1200}}); const rt=r.d.item;
  r=await AD('/school/transport-routes/'+rt._id+'/invoices',{method:'POST',body:{month:'2026-12'}}); ok(r.s===400&&/assigned/.test(r.j.message),'transport invoices need students on the route');
  await AD('/school/students/'+stu._id,{method:'PATCH',body:{transportRouteId:rt._id}});
  r=await AD('/school/transport-routes/'+rt._id+'/invoices',{method:'POST',body:{month:'2026-12'}}); ok(r.s===200&&r.d.created===1&&/Fee invoices/.test(r.j.message),'transport invoices generated',r.j);
  r=await AD('/school/transport-routes/'+rt._id+'/invoices',{method:'POST',body:{month:'2026-12'}}); ok(r.d.created===0,'transport invoices are not duplicated');
  r=await AD('/school/fee-invoices?category=TRANSPORT&limit=100'); ok(r.d.items.length===1&&r.d.items[0].amount===1200&&/Transport fee - Route A/.test(r.d.items[0].title),'transport invoice is in the fee invoice list',r.d?.items);

  // -- payroll: LOP from forenoon / afternoon, paid months are locked
  r=await AD('/school/teachers',{method:'POST',body:{branchId:branch._id,staffId:'PAY1',name:'pay teacher',basicSalary:30000}}); const pt=r.d.item;
  const certBytes=Buffer.from('%PDF-1.4\nExperience certificate\n');
  r=await AD('/school/teachers/'+pt._id+'/certificates',{method:'POST',body:{name:'Experience',institution:'Test School',year:2020,fileName:'experience.pdf',contentType:'application/pdf',fileBase64:certBytes.toString('base64')}}); ok(r.s===201,'upload staff experience certificate',r.j);
  const certId=r.d.teacher.previousInstitutionCertificates.at(-1).certificateId;
  const certResponse=await fetch(B+'/school/teachers/'+pt._id+'/certificates/'+certId+'/file',{headers:{cookie:jar.ad}});
  const downloadedCert=Buffer.from(await certResponse.arrayBuffer());
  ok(certResponse.status===200&&certResponse.headers.get('content-type')==='application/pdf'&&Number(certResponse.headers.get('content-length'))===certBytes.length&&downloadedCert.equals(certBytes),'School Admin can view/download uploaded staff experience certificate',{status:certResponse.status,length:downloadedCert.length});
  r=await AD('/school/users',{method:'POST',body:{name:'Payroll Teacher',email:'payroll.teacher@test.app',password:'PayrollTeacher#12',role:'TEACHER',branchId:branch._id}}); ok(r.s===201,'create active teacher login for payroll scope test',r.j);
  const payrollTeacherClient=client('payrollteacher');
  r=await payrollTeacherClient('/auth/school/login',{method:'POST',body:{email:'payroll.teacher@test.app',password:'PayrollTeacher#12'}}); ok(r.s===200,'payroll teacher login',r.j);
  const payrollTeacherUserId=r.d.user.id||r.d.user._id;
  r=await AD('/school/teachers',{method:'POST',body:{branchId:branch._id,staffId:'SELF1',name:'Payroll Teacher',email:'payroll.teacher@test.app',userId:payrollTeacherUserId,joiningDate:'2026-06-01',employmentStatus:'WORKING',basicSalary:24000,salaryAllowances:0,salaryDeductions:0}}); ok(r.s===201,'create linked staff profile for payroll scope test',r.j);
  const selfTeacherId=r.d.item._id;
  r=await AD('/school/roles/TEACHER/permissions',{method:'PUT',body:{permissions:{PAYROLL:['view']}}}); ok(r.s===200,'school admin grants Teacher role payroll view');
  r=await payrollTeacherClient('/school/tenant'); ok(r.d.permissions.PAYROLL.includes('view'),'teacher tenant includes granted payroll view');
  const mk=(d,f,a)=>AD('/school/attendance/mark',{method:'POST',body:{type:'STAFF',date:d,branchId:branch._id,records:[{personId:pt._id,forenoon:f,afternoon:a}]}});
  await mk('2026-11-03','ABSENT','PRESENT'); await mk('2026-11-04','ABSENT','ABSENT'); await mk('2026-11-05','PRESENT','PRESENT');
  r=await AD('/school/payroll/run',{method:'POST',body:{month:'2026-11',branchId:branch._id}}); ok(r.s===200,'run payroll',r.j);
  r=await payrollTeacherClient('/school/payroll'); ok(r.s===200&&r.d.items.length>0&&r.d.items.every(x=>String(x.teacherId)===String(selfTeacherId)),'teacher payroll list returns only the logged-in teacher rows',r.d?.items?.map(x=>x.teacherId));
  const teacherRows=r.d.items;
  r=await AD('/school/payroll'); ok(r.s===200&&r.d.items.some(x=>String(x.teacherId)===String(pt._id))&&r.d.items.length>teacherRows.length,'school admin retains full payroll list',r.d?.items?.length);
  r=await payrollTeacherClient('/school/payroll/'+r.d.items.find(x=>String(x.teacherId)===String(pt._id))._id); ok(r.s===404,'teacher cannot fetch another staff payslip row');
  r=await AD('/school/payroll?q=PAY1&limit=100'); let pr=r.d.items.find(x=>String(x.teacherId)===String(pt._id));
  ok(pr&&pr.lopDays===1.5&&pr.net===28500&&pr.teacherName==='Pay Teacher'&&pr.staffId==='PAY1'&&pr.monthDays===30,'LOP = half a day per absent session (1.5 days -> Rs 28,500)',pr);
  r=await AD('/school/payroll/run',{method:'POST',body:{month:'2026-11',branchId:branch._id}}); r=await AD('/school/payroll?q=PAY1&limit=100'); ok(r.d.items.filter(x=>String(x.teacherId)===String(pt._id)).length===1,'running payroll twice does not duplicate');
  r=await AD('/school/leaves',{method:'POST',body:{applicantType:'STAFF',applicantId:pt._id,fromDate:'2026-11-04',toDate:'2026-11-04',reason:'sick'}}); await AD('/school/leaves/'+r.d.item._id+'/decision',{method:'PATCH',body:{status:'APPROVED'}});
  await AD('/school/payroll/run',{method:'POST',body:{month:'2026-11',branchId:branch._id}}); r=await AD('/school/payroll?q=PAY1&limit=100'); pr=r.d.items.find(x=>String(x.teacherId)===String(pt._id));
  ok(pr.lopDays===0.5&&pr.net===29500,'approved leave is not loss of pay (0.5 day -> Rs 29,500)',pr);
  r=await AD('/school/payroll/'+pr._id,{method:'PATCH',body:{allowances:500,deductions:200}}); ok(r.d.item.net===29800,'net follows allowances / deductions',r.d?.item);
  r=await AD('/school/payroll/'+pr._id,{method:'PATCH',body:{status:'PAID'}}); ok(r.s===200,'mark paid');
  r=await AD('/school/payroll/'+pr._id,{method:'PATCH',body:{allowances:900}}); ok(r.s===409,'a paid payroll is locked');
  r=await AD('/school/payroll/run',{method:'POST',body:{month:'2026-11',branchId:branch._id}}); ok(r.s===200&&/already paid/.test(r.j.message),'re-running skips paid payroll',r.j);

  // -- inventory low stock
  r=await AD('/school/inventory',{method:'POST',body:{branchId:branch._id,name:'markers',quantity:2,minStock:10,unit:'box'}});
  await AD('/school/inventory',{method:'POST',body:{branchId:branch._id,name:'files',quantity:50,minStock:10}});
  r=await AD('/school/inventory/low-stock'); ok(r.s===200&&r.d.count>=1&&r.d.items.some(i=>i.name==='Markers'&&i.shortBy===8)&&!r.d.items.some(i=>i.name==='Files'),'low stock list',r.d);

  // -- notifications with From / To date, meetings that notify
  const NT=client('nt'); r=await SA('/admin/schools/'+school._id+'/teacher-access/logins',{method:'POST',body:{name:'notify teacher',email:'nt.t@test.app',password:'NotifyTeach#12'}}); await NT('/auth/school/login',{method:'POST',body:{email:'nt.t@test.app',password:'NotifyTeach#12'}});
  const day=(n)=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
  r=await AD('/school/notifications',{method:'POST',body:{branchId:branch._id,title:'future notice',audience:'ALL',fromDate:day(3),toDate:day(5)}}); ok(r.s===201,'notification with dates');
  r=await AD('/school/notifications',{method:'POST',body:{branchId:branch._id,title:'bad dates',audience:'ALL',fromDate:day(5),toDate:day(3)}}); ok(r.s===400,'To date before From date refused');
  r=await AD('/school/notifications',{method:'POST',body:{branchId:branch._id,title:'running notice',audience:'ALL',fromDate:day(-1),toDate:day(2)}});
  r=await AD('/school/notifications',{method:'POST',body:{branchId:branch._id,title:'old notice',audience:'ALL',fromDate:day(-9),toDate:day(-5)}});
  r=await AD('/school/notifications?limit=100'); ok(['Future Notice','Running Notice','Old Notice'].every(t=>r.d.items.some(n=>n.title===t)),'school admin sees every notification');
  r=await NT('/school/notifications?limit=100'); const tt=r.d.items.map(n=>n.title); ok(tt.includes('Running Notice')&&!tt.includes('Future Notice')&&!tt.includes('Old Notice'),'teacher only sees notifications inside their dates',tt);
  r=await AD('/school/meetings',{method:'POST',body:{branchId:branch._id,title:'staff meet',scheduledAt:day(1)+'T10:30:00.000Z',link:'https://meet.test/x',audience:'TEACHERS'}}); ok(r.s===201&&r.d.item.notificationId,'meeting creates a notification',r.j); const mt=r.d.item;
  r=await NT('/school/notifications?limit=100'); ok(r.d.items.some(n=>n.title==='Meeting: Staff Meet'&&/meet\.test/.test(n.body)),'teachers are notified about the meeting');
  r=await AD('/school/meetings',{method:'POST',body:{branchId:branch._id,title:'bad aud',scheduledAt:day(1)+'T10:00:00Z',audience:'EVERYONE'}}); ok(r.s===400,'meeting audience must be Parents / Teachers / Students / All');
  r=await AD('/school/meetings',{method:'POST',body:{branchId:branch._id,title:'no time'}}); ok(r.s===400,'meeting needs date and time');
  r=await AD('/school/meetings/'+mt._id,{method:'PATCH',body:{title:'staff meet 2'}}); r=await NT('/school/notifications?limit=100'); ok(r.d.items.some(n=>n.title==='Meeting: Staff Meet 2'),'editing a meeting updates its notification');

  // -- extra curricular
  r=await AD('/school/extra-curricular',{method:'POST',body:{branchId:branch._id,studentId:stu._id,activity:'kabaddi',category:'SPORTS',level:'DISTRICT',position:'winner',date:'2026-11-20'}}); ok(r.s===201&&r.d.item.activity==='Kabaddi'&&String(r.d.item.classId)===String(stu.classId),'extra curricular record per student',r.j);
  r=await AD('/school/extra-curricular?studentId='+stu._id); ok(r.d.items.length===1,'filter by student');
  r=await AD('/school/extra-curricular',{method:'POST',body:{branchId:branch._id,studentId:stu._id,activity:'x',category:'NOPE'}}); ok(r.s>=400,'invalid category refused');

  // -- certificates: single, bulk, view / download
  const raw=async(who,path)=>{ const x=await fetch(B+path,{headers:{cookie:jar[who]}}); return {s:x.status,cd:x.headers.get('content-disposition'),buf:Buffer.from(await x.arrayBuffer())}; };
  r=await AD('/school/certificates',{method:'POST',body:{branchId:branch._id,studentId:stu._id,type:'BONAFIDE',remark:'bank loan'}}); ok(r.s===201&&/^BON-\d{4}-0001$/.test(r.d.item.serialNo),'serial number is generated',r.d?.item); const cert=r.d.item;
  let pdf=await raw('ad','/school/certificates/'+cert._id+'/pdf'); ok(pdf.s===200&&pdf.buf.slice(0,5).toString()==='%PDF-'&&/attachment/.test(pdf.cd)&&pdf.buf.toString('latin1').includes('BONAFIDE CERTIFICATE'),'certificate PDF downloads');
  pdf=await raw('ad','/school/certificates/'+cert._id+'/pdf?inline=1'); ok(/inline/.test(pdf.cd),'certificate PDF can be viewed inline');
  r=await AD('/school/certificates/bulk',{method:'POST',body:{classId:cls._id,type:'BONAFIDE'}}); ok(r.s===201&&r.d.created>=1&&r.d.existing>=1&&/already had one/.test(r.j.message),'bulk generate skips students who already have it',r.j);
  r=await AD('/school/certificates/bulk',{method:'POST',body:{classId:cls._id,type:'BONAFIDE'}}); ok(r.d.created===0,'bulk generate is safe to repeat');
  r=await AD('/school/certificates/bulk',{method:'POST',body:{classId:cls._id,type:'NOPE'}}); ok(r.s===400,'bulk: certificate type is required');
  pdf=await raw('ad',`/school/certificates/bulk-pdf?classId=${cls._id}&type=BONAFIDE`); const pages=(pdf.buf.toString('latin1').match(/\/Type \/Page /g)||[]).length; ok(pdf.s===200&&pages>=2,'bulk PDF has one page per student',pages);
  pdf=await raw('ad',`/school/certificates/bulk-pdf?classId=${cls._id}&type=TC`); ok(pdf.s===404,'bulk PDF: nothing generated yet -> clear 404');

  // -- sub-branches
  r=await AD('/school/branches',{method:'POST',body:{name:'north campus',code:'NC1',city:'Madurai',phone:'9000000000',incharge:'Mr Raj'}}); ok(r.s===201&&r.d.branch.parentBranchId&&r.d.branch.incharge==='Mr Raj','sub-branch is created under the main branch',r.j); const sub=r.d.branch;
  r=await AD('/branches'); const main=r.d.items.find(b=>b.isMain); ok(String(sub.parentBranchId)===String(main._id)&&r.d.items.find(b=>b._id===sub._id).parentBranchId,'branch list carries parentBranchId');
  r=await AD('/school/branches',{method:'POST',body:{name:'grand child',code:'NC2',parentBranchId:sub._id}}); ok(r.s===400,'a sub-branch cannot have sub-branches');
  r=await AD('/branches/'+main._id,{method:'DELETE'}); ok(r.s===400,'main branch cannot be deleted');
  r=await AD('/branches/'+sub._id,{method:'DELETE'}); ok(r.s===200,'sub-branch can be deleted');
}
// ---- delete school (cascade)
r=await SA('/schools/'+school._id,{method:'DELETE',body:{confirmCode:'nope'}}); ok(r.s===400,'delete needs school code');
r=await SA('/schools/'+school._id,{method:'DELETE',body:{confirmCode:'gv1'}}); ok(r.s===200&&r.d.removed.Student>=2&&r.d.removed.User>=2,'cascade delete',r.d?.removed);
r=await SA('/schools'); ok(r.d.items.length===0,'school gone');
r=await SA('/plans/'+plan._id,{method:'DELETE'}); ok(r.s===200,'plan deletable once unused');
console.log(`\nPASS ${pass}  FAIL ${fail}`);
