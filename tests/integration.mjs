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
r=await SA('/subscriptions/assign',{method:'POST',body:{schoolId:school._id,planId:plan._id}}); r=await SA('/subscriptions/'+r.d.subscription._id,{method:'DELETE'}); ok(r.s===200,'assign + delete subscription');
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
r=await SA('/admin/roles'); ok(r.s===200&&r.d.roles.length===5&&r.d.scope==='platform'&&r.d.matrix.TEACHER.STUDENTS.includes('view'),'roles (platform)',r.d?.roles?.length);
r=await SA('/admin/roles/PARENT/permissions',{method:'PUT',body:{permissions:{STUDENTS:['view']}}}); ok(r.s===400,'parent role is locked');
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
r=await AD('/school/roles/SCHOOL_ADMIN/permissions',{method:'PUT',body:{permissions:{}}}); ok(r.s===400,'school admin role locked');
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
r=await SA('/subscriptions/assign',{method:'POST',body:{schoolId:school._id,planId:plan._id}}); ok(r.s===201,'renew');
r=await SA('/subscriptions'); const mine=r.d.items.filter(x=>String(x.schoolId._id)===String(school._id));
ok(mine.filter(x=>x.status==='ACTIVE').length===1,'renew leaves exactly ONE active subscription',mine.map(x=>x.status));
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
// ---- delete school (cascade)
r=await SA('/schools/'+school._id,{method:'DELETE',body:{confirmCode:'nope'}}); ok(r.s===400,'delete needs school code');
r=await SA('/schools/'+school._id,{method:'DELETE',body:{confirmCode:'gv1'}}); ok(r.s===200&&r.d.removed.Student>=2&&r.d.removed.User>=2,'cascade delete',r.d?.removed);
r=await SA('/schools'); ok(r.d.items.length===0,'school gone');
r=await SA('/plans/'+plan._id,{method:'DELETE'}); ok(r.s===200,'plan deletable once unused');
console.log(`\nPASS ${pass}  FAIL ${fail}`);
