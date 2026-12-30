// Offline school pages and Android IPC. No real server, account or credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1426';
const origin = 'https://school.example';
const source=fs.readFileSync('src-tauri/gen/android/app/src/main/assets/kezhi-exam-page.js','utf8');
const headers='<tr><th>课程名称</th><th>考试时间</th><th>考场名称</th><th>座位号</th><th>其他字段</th></tr>';
const cells='<tr><td>高等数学</td><td>2027年1月6日 08:20-10:20</td><td>教学楼 302</td><td>06</td><td>不应采集</td></tr>';

async function school(browser) {
  const page=await browser.newPage();
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}));
  await page.goto(origin+'/home');
  const capture=async (html,semester=1,queried=false)=>{
    if (html) await page.setContent(html);
    return JSON.parse(await page.evaluate(source+'(2026,'+semester+','+queried+')'));
  };
  const menu=await capture('<a href="/apply">考试报名</a><a href="/online">考试</a><a href="/exams">个人考试安排查询</a>');
  assert.equal(menu.url, origin+'/exams');
  assert.equal((await capture('<a href="https://external.example/exams">考试查询</a>')).state,'waiting');
  assert.equal((await capture('<table>'+headers.replace('其他字段','学号')+cells+'</table>')).state,'waiting');
  assert.equal((await capture('<h1>考试安排</h1><p>暂无数据</p>')).state,'empty');
  assert.equal((await capture('<h1>考试信息</h1><select id="xnm"><option>2024</option><option>2025</option></select>')).state,'term');
  const cards = await capture('<h1>我的考试</h1><article><p>考试课程名称：大学语文</p>'+
    '<p>考试日期及时间：2027-01-05 9:10-11:10</p><p>考场地点：A-202</p><p>考试座位号：18</p><p>备注：不应采集</p></article>'+
    '<article><p>学号：模拟</p><p>课程名称：其他学生</p><p>考试时间：2027-01-05 9:10-11:10</p></article>');
  assert.deepEqual(cards.tables,[{headers:['课程名称','考试时间','考试地点','座位号'],rows:[['大学语文','2027-01-05 9:10-11:10','A-202','18']]}]);
  const dl = await capture('<h2>学生个人考试安排表</h2><dl><dt>课程名</dt><dd>英语</dd>'+
    '<dt>考试时间段</dt><dd>2027-1-9 8:00-9:40</dd><dt>座位号</dt><dd>05</dd></dl>');
  assert.deepEqual(dl.tables[0].rows,[['英语','2027-1-9 8:00-9:40','05']]);
  const query='<h1>考试安排查询</h1><select id="xnm"><option>2025</option><option>2026</option></select>'+
    '<select name="xqm"><option value="12">第二学期</option><option value="3">第一学期</option></select>'+
    '<button onclick="window.queries=(window.queries||0)+1">查询</button><table>'+headers+cells+'</table>';
  assert.equal((await capture(query)).state,'waiting');
  assert.equal((await capture()).state,'waiting');
  assert.equal((await capture()).state,'queried');
  const result=await capture(undefined,1,true);
  assert.equal(result.state,'ready');
  assert.deepEqual(await page.evaluate(()=>[...Array.from(document.querySelectorAll('select'),e=>e.value),window.queries]),['2026','3',1]);
  assert.deepEqual(result.tables[0].headers,['课程名称','考试时间','考场名称','座位号']);
  assert(!JSON.stringify(result).includes('不应采集'));
  assert.equal((await capture(undefined,2)).state,'term');
  const grid='<div class="ui-jqgrid"><table class="ui-jqgrid-htable"><thead>'+headers+'</thead></table>'+
    '<table><tbody>'+cells+'</tbody></table></div>';
  const split=await capture(grid);
  assert.deepEqual(split.tables,result.tables);
  assert.equal((await capture('<h1>考试信息</h1><button onclick="window.queries++">查询</button>'+grid,1,true)).state,'ready');
  assert.equal(await page.evaluate(()=>window.queries),1);
  await page.close();
  console.log('PASS exam menu, school origin, personal columns, roster rejection, term selection, empty and split tables');
  return result;
}

async function homeExamTab(browser) {
  const page=await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}));
  await page.goto(origin+'/home');
  const capture=async()=>JSON.parse(await page.evaluate(source+'(2026,1,false)'));
  const tabs=href=>`<ul class="nav nav-tabs" role="tablist">
      <li class="active"><a data-toggle="tab" href="#grades">成绩</a></li>
      <li><a id="exam-tab" data-toggle="tab" href="${href}">考试</a></li>
    </ul>`;
  // A bare exam link, registration, or a cross-origin target must never be activated.
  await page.setContent('<a href="/online">考试</a><a href="/apply">考试报名</a>'+tabs('https://external.example/exams'));
  await page.evaluate(()=>{
    window.clicks=[];
    document.addEventListener('click',e=>{e.preventDefault(); window.clicks.push(e.target.id);});
  });
  assert.equal((await capture()).state,'waiting');
  assert.deepEqual(await page.evaluate(()=>window.clicks),[]);
  let result;
  for (const href of ['#exam-pane','javascript:void(0)']) {
    await page.setContent(`<h2>课表信息</h2><div style="height:900px">课表</div>
      <section><h3>消息</h3><ul><li>2026-2027-1-消息误读-2027-01-03(08:00-10:00)-M-100</li></ul></section>
      <section>${tabs(href)}<div class="tab-content">
        <div id="grades" class="tab-pane active">2026-2027-1-成绩误读-2027-01-04(08:00-10:00)-G-101</div>
        <div id="exam-pane" class="tab-pane" hidden>暂无数据</div>
      </div></section>`);
    await page.evaluate(()=>{
      window.clicks=[];
      const tab=document.getElementById('exam-tab'), pane=document.getElementById('exam-pane');
      if(tab.getAttribute('href').startsWith('javascript:')) tab.dataset.target='#exam-pane';
      document.addEventListener('click',e=>{
        e.preventDefault();
        window.clicks.push(e.target.id);
        if(e.target!==tab) return;
        tab.parentElement.previousElementSibling.classList.remove('active');
        tab.parentElement.classList.add('active');
        document.getElementById('grades').hidden=true;
        pane.hidden=false;
        pane.classList.add('active');
        // Deliver the response only after the next poll. The placeholder is stale.
        window.deliver=()=>{ pane.innerHTML=`<ul>
          <li><a>2026-2027-1-示例英语(一)-2027-01-12(09:00-11:00)-B-B305</a></li>
          <li><a title="2026-2027-1-模拟设计-基础-2027-01-09(14:30-16:30)-D-D303">2026-2027-1-模拟设计-基础-2027-01-09(14:30...</a></li>
          <li>2026-2027-2-其他学期-2027-06-16(08:00-10:00)-A-A201</li>
        </ul>`; };
      });
    });
    assert.equal((await capture()).state,'exam-tab');
    assert.equal((await capture()).state,'exam-tab');
    await page.evaluate(()=>window.deliver());
    result=await capture();
    assert.equal(result.state,'ready');
    assert.deepEqual(result.tables[0].headers,['学年学期','课程名称','考试时间','考试地点']);
    assert.deepEqual(result.tables.map(t=>t.rows.length),[3]);
    assert.doesNotMatch(JSON.stringify(result),/误读|\.\.\./);
    assert.deepEqual(await page.evaluate(()=>window.clicks),['exam-tab']);
  }
  await page.close();
  console.log('PASS homepage single exam tab activation, delayed list, full title, unrelated and external links ignored');
  return result;
}

async function visibleExamPage(browser) {
  const page=await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
  const list=Array.from({length:5},(_,i)=>
    `<li><a>2026-2027-1-仿真课程${i+1}-2027-01-${20+i}(10:10-11:40)-D-T10${i+1}</a></li>`).join('');
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<h1>我的考试</h1><ul>'+list+'</ul>'}));
  await page.goto(origin+'/home');
  const capture=async (manual=true)=>JSON.parse(await page.evaluate(source+(manual?'(0,0,true,true)':'(2026,1,false)')));
  const setDocument=async html=>{
    await page.setContent(html);
    await page.evaluate(()=>{
      window.actions=[];
      for(const type of ['click','change','submit']) document.addEventListener(type,event=>{
        event.preventDefault();
        window.actions.push(event.type+':'+event.target.id);
      },true);
    });
  };
  const actions=()=>page.evaluate(()=>window.actions);
  const assertPersonal=result=>{
    assert.equal(result.state,'ready');
    const rows=result.tables.flatMap(t=>t.rows);
    assert.equal(rows.length,5);
    for(let i=0;i<5;i++) assert.deepEqual(rows[i],['2026-2027-1','仿真课程'+(i+1),
      '2027-01-'+(20+i)+'(10:10-11:40)','D-T10'+(i+1)]);
    assert.doesNotMatch(JSON.stringify(result),/误收|隐藏|学号/);
  };

  // The grades and exam list can be several wrappers away from the tab strip, with no target ID.
  await setDocument(`<section><h2>消息</h2><ul><li>2026-2027-1-消息误收-2027-01-02(14:00-15:00)-T-1</li></ul></section>
    <section class="active"><header><div><div><div><ul class="nav nav-tabs" role="tablist">
      <li class="active"><a id="grade" href="javascript:void(0)">成绩</a></li>
      <li><a id="exam" href="javascript:void(0)">考试</a></li>
    </ul></div></div></div></header><hr>
    <div><div class="tab-content">
      <div class="tab-pane active"><ul><li>2026-2027-1-成绩误收-2027-01-04(14:00-15:00)-T-2</li></ul></div>
      <div class="tab-pane" hidden><ul>${list}</ul></div>
    </div></div></section>`);
  await page.evaluate(()=>{
    const exam=document.getElementById('exam');
    exam.onclick=()=>{
      exam.parentElement.previousElementSibling.classList.remove('active');
      exam.parentElement.classList.add('active');
      const [grades,panel]=document.querySelectorAll('.tab-pane');
      grades.classList.remove('active');
      grades.hidden=true;
      panel.classList.add('active');
      panel.hidden=false;
    };
  });
  assert.notEqual((await capture()).state,'ready','manual read never activates an inactive exam tab');
  assert.deepEqual(await actions(),[]);
  assert.equal((await capture(false)).state,'exam-tab');
  assertPersonal(await capture(false));
  assertPersonal(await capture());
  assert.deepEqual(await actions(),['click:exam']);

  await setDocument(`<h1>我的考试</h1><select id="xnm"><option>2025</option><option selected>2026</option></select>
    <button id="search">查询</button><a id="other" href="#other">考试安排查询</a>
    <ul>${list}<li hidden>2026-2027-1-隐藏-2027-01-05(10:00-11:00)-D-102</li>
      <li style="visibility:hidden">2026-2027-1-隐藏-2027-01-06(10:00-11:00)-D-103</li></ul>`);
  const result=await capture();
  assertPersonal(result);
  assert.deepEqual(await actions(),[]);

  for (const html of [
    '<h1>我的考试</h1><iframe src="https://outside.example/list"></iframe>',
    '<h1>考试安排</h1><table>'+headers.replace('其他字段','学号')+cells+'</table>',
    '<h1>我的考试</h1><p>暂无数据</p><button>查询</button>',
    '<input type="password"><h1>考试安排</h1><ul>'+list+'</ul>',
  ]) {
    await setDocument(html);
    const rejected=await capture();
    assert.notEqual(rejected.state,'ready');
    assert(!rejected.tables?.some(t=>t.rows.length));
    assert.deepEqual(await actions(),[]);
  }
  await page.close();
  console.log('PASS nonadjacent tabs, five visible exam rows, read-only manual capture, login and roster exclusion');
  return result;
}

// Exercise the real Kotlin wrappers as well as the asset. WebView returns a quoted
// string to Android, or null when script execution fails inside the school page.
async function webViewExamReader(browser) {
  const kt=fs.readFileSync('src-tauri/gen/android/app/src/main/java/app/kezhi/android/ExamPageReader.kt','utf8');
  const wrapper=kt.split('internal fun request(')[1].split('return """')[1].split('""".trimIndent()')[0];
  const lines=kt.split('internal fun visibleLines(')[1].split('"""')[1].replaceAll('$origin',JSON.stringify(origin));
  const request=manual=>wrapper.replaceAll('$origin',JSON.stringify(origin))
    .replace('$script',()=>source).replace('$args',manual?'0,0,true,true':'2026,1,false,false');
  const page=await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}));
  await page.goto(origin+'/home');
  // Some portals define their own map with get/put and no has/set/values.
  const legacy=(script,noJSON=false)=>page.evaluate('(function(){var Array={},Map=function(){this.get=function(){}};'+
    (noJSON?'var JSON={};':'')+'return ('+script+');})()');
  const entries=Array.from({length:5},(_,i)=>'2026-2027-1-仿真课程'+(i+1)+'-2027-01-'+(20+i)+'(10:10-11:40)-D-T10'+(i+1));
  const list='<ul>'+entries.map(line=>'<li><a>'+line+'</a></li>').join('')+'</ul>';
  const noise='<section><h3>消息</h3><p>2026-2027-1-无关消息-2027-01-10(09:00-11:00)-D-T101</p></section>';
  const tabs='<ul class="nav nav-tabs"><li class="active"><a href="#scores">成绩</a></li>'+
    '<li><a href="#exams" id="select-exam">考试</a></li></ul>';
  await page.setContent(noise+tabs+'<section id="scores">成绩内容</section><section id="exams" hidden>'+list+'</section>'+noise);
  await page.evaluate(()=>{
    const button=document.getElementById('select-exam');
    window.examClicks=0;
    button.onclick=e=>{
      e.preventDefault();window.examClicks++;
      button.parentElement.previousElementSibling.className='';
      button.parentElement.className='active';
      document.getElementById('scores').hidden=true;
      document.getElementById('exams').hidden=false;
    };
  });
  assert.equal(await legacy(lines,true),'waiting');
  assert.equal(JSON.parse(await legacy(request(false))).state,'exam-tab');
  for (const manual of [true,false]) {
    const data=JSON.parse(await legacy(request(manual)));
    assert.equal(data.tables[0].rows.length,5);
    assert.equal(JSON.parse(await legacy(request(manual),true)).state,'script-error');
    assert.equal(await legacy(lines,true),'exam-lines\n'+entries.join('\n'));
  }
  assert.equal(await page.evaluate(()=>window.examClicks),1);
  const home='<div>成绩\t考试</div>'+list;
  await page.setContent('<iframe src="/embedded"></iframe>');
  await page.evaluate(html=>document.querySelector('iframe').contentDocument.body.innerHTML=html,home);
  assert.equal(await legacy(lines,true),'exam-lines\n'+entries.join('\n'));
  for (const [html,expected] of [
    ['<input type="password">'+home,'login'],
    [noise+list,'waiting'],
    [tabs+list,'waiting'],
    ['<p>成绩 考试</p><p>学号 考生姓名</p>'+list,'waiting'],
    ['<iframe src="https://outside.example/exams"></iframe>','waiting'],
  ]) {
    await page.setContent(html);
    assert.equal(await legacy(lines,true),expected);
  }
  await page.setContent(home);
  assert.equal(await legacy(lines.replaceAll(origin,'https://wrong.example'),true),'origin');
  await page.close();
  console.log('PASS Android script wrappers, missing host APIs, independent visible lines, origin and roster guards');
}

async function application(browser,result,home,visiblePage) {
  const page=await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 Android Synthetic'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(9000);
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.addInitScript(data=>{
    window.logs=[];
    window.examPage=data;
    window.__TAURI_INTERNALS__={invoke:async(command,args)=>{
      if (command==='load_local_accounts') return [{id:'account',schoolId:'custom-school-example',label:'模拟账号',createdAt:'2026-10-01',loginUrl:'https://school.example/login'}];
      if (command==='open_school_login') {
        window.openRequest=args.request;
        window.browserPolls=0;
        return {windowLabel:'android-school-login',reused:false};
      }
      if (command==='school_login_status') {
        window.statusRequest=args.request;
        if (++window.browserPolls===1) return {windowOpen:true,authenticated:false,sessionCookieCount:0};
        return {windowOpen:false,authenticated:!!window.confirmedExam,
          pageSnapshot:window.confirmedExam && JSON.stringify(window.confirmedExam),sessionCookieCount:0};
      }
      if (command==='hide_school_login') return;
      if (command==='refresh_school_exams') {
        window.logs.push(args);
        if(window.pause) return new Promise(resolve=>{window.finish=()=>resolve(window.examPage);});
        if(window.verification) throw Error('请完成验证码');
        return window.examPage;
      }
      throw Error('unexpected '+command);
    }};
  },result);
  await page.goto(base+'/scripts/ui-fixtures.html');
  const parsed=await page.evaluate(async home=>{
    const {parseSchoolExams}=await import('/src/exams/schoolExams.ts');
    const term={schoolId:'custom-school-example',accountId:'account',academicYear:2026,semester:1};
    const {exams,skipped}=parseSchoolExams(home,term,'https://school.example/login');
    return {skipped, rows:exams.map(e=>[e.title,e.date,e.startTime,e.endTime,e.location])};
  },home);
  assert.equal(parsed.skipped,1);
  assert.deepEqual(parsed.rows,[
    ['示例英语(一)','2027-01-12','09:00','11:00','B-B305'],
    ['模拟设计-基础','2027-01-09','14:30','16:30','D-D303'],
  ]);
  console.log('PASS homepage records parse with date, both times, hyphens in subjects and rooms, term filtering');
  await page.evaluate(()=>{document.documentElement.dataset.theme='light';});
  await page.evaluate(async()=>{
    const {createElement:h,useState,useRef,StrictMode}=(await import('/node_modules/.vite/deps/react.js')).default;
    const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
    await import('/src/ui/native.css');
    await import('/src/ui/native-shell.css');
    const {useSchoolExams}=await import('/src/exams/useSchoolExams.ts');
    const {ExamsPage}=await import('/src/components/ExamsPage.tsx');
    document.body.replaceChildren();
    const el=document.createElement('div');
    document.body.append(el);
    const root=createRoot(el);
    const today=new Date();
    const noop=()=>{};
    function Fixture() {
      const [snapshot,setSnapshot]=useState(()=>window.saved||{schoolId:'custom-school-example',accountId:'account',academicYear:2026,semester:1,exams:[]});
      window.saved=snapshot; window.change=setSnapshot;
      const snapshotRef=useRef(snapshot); snapshotRef.current=snapshot;
      const examSync=useSchoolExams({snapshotRef,setSnapshot,ready:true,blocked:false,autoScheduleRefresh:true,today,onConnect:noop,notify:noop});
      window.afterImport=examSync.afterImport;
      return h('div',{className:'app-shell','data-page':'考试'}, h('main',{className:'main-area'},
        h('div',{className:'page-transition'},h(ExamsPage,{examSync,exams:snapshot.exams,onEdit:noop,onBack:noop,onSettings:noop,onImport:noop,onToast:noop}))));
    }
    window.mount=key=>root.render(h(StrictMode,null,h(Fixture,{key})));
    window.mount(1);
  });
  const card=page.locator('.exam-sync-card');
  await card.getByText('新增 1 场，更新 0 场').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.logs),[{request:{schoolId:'custom-school-example',accountId:'account',academicYear:2026,semester:1},examUrl:null}]);
  await page.evaluate(()=>window.mount(2));
  await card.getByText(/上次检查.*新增 1 场/).waitFor();
  await page.waitForTimeout(5300);
  assert.equal(await page.evaluate(()=>window.logs.length),1);
  await card.locator('summary').click();
  const save=card.getByRole('button',{name:'保存并同步',exact:true});
  const url=card.locator('input[type=url]');
  await url.fill('https://external.example/exams');
  await save.click();
  await card.getByText(/必须与已保存/).waitFor();
  assert.equal(await page.evaluate(()=>window.logs.length),1);
  await url.fill(origin+'/exams');
  await page.evaluate(()=>window.examPage.tables[0].rows[0][2]='教学楼 408');
  await save.click();
  await card.getByText('新增 0 场，更新 1 场').waitFor();
  assert.equal(await page.evaluate(()=>window.saved.exams[0].location),'教学楼 408');
  assert.equal(await page.evaluate(()=>window.logs.at(-1).examUrl),origin+'/exams');
  assert(await card.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  await page.screenshot({path:'tmp/exam-sync.png'});
  await card.getByRole('checkbox').uncheck();
  await page.evaluate(()=>window.mount(3));
  await card.getByText('手动检查').waitFor();
  await page.evaluate(()=>window.afterImport(window.saved,false));
  await page.waitForTimeout(650);
  assert.equal(await page.evaluate(()=>window.logs.length),2);
  await page.evaluate(()=>{window.examPage.tables[0].rows[0][3]='18';window.afterImport(window.saved,true);});
  await page.waitForFunction(()=>window.saved.exams[0].seat==='18');
  assert.equal(await page.evaluate(()=>window.logs.length),3);
  await page.evaluate(()=>window.verification=true);
  await card.getByText('同步考试',{exact:true}).click();
  await card.getByText('请完成验证码').waitFor();
  assert.equal(await page.evaluate(()=>window.saved.exams.length),1);
  const open=card.getByRole('button',{name:'打开教务页',exact:true});
  await open.click();
  await card.getByText(/已关闭教务页/).waitFor();
  const expected={schoolId:'custom-school-example',accountId:'account',purpose:'exam-page',loginUrl:origin+'/login'};
  const session=await page.evaluate(()=>[window.openRequest,window.statusRequest]);
  assert.deepEqual(session,[expected,expected]);
  assert.equal(await page.evaluate(()=>window.saved.exams.length),1,'cancel preserves exams');
  await page.evaluate(data=>{window.confirmedExam=data;},visiblePage);
  await open.click();
  await card.getByText('新增 5 场，更新 0 场').waitFor();
  const captured=await page.evaluate(()=>window.saved.exams.filter(e=>e.title.startsWith('仿真课程')));
  assert.equal(captured.length,5);
  assert(captured.some(e=>e.date==='2027-01-20' && e.startTime==='10:10' && e.endTime==='11:40' && e.location==='D-T101'));
  assert.equal(await page.evaluate(()=>window.saved.exams.length),6);
  assert.equal(await page.evaluate(()=>window.logs.length),4,'visible read must not retry automatic sync');
  console.log('PASS manual browser cancel, confirmed read without cookies and five exams added alongside existing data');
  await page.evaluate(()=>{window.verification=false;window.pause=true;});
  await card.getByText('同步考试',{exact:true}).click();
  await page.waitForFunction(()=>!!window.finish);
  await page.evaluate(()=>window.change(s=>({...s,semester:2,accountId:'another',exams:[]})));
  await page.waitForFunction(()=>window.saved.semester===2);
  await page.evaluate(()=>window.finish());
  await card.getByText('同步考试',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.saved.exams.length),0);
  assert.equal(await card.getByText(/上次检查/).count(),0);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS foreground daily sync, restart, manual sync, secure URL, saved switch, verification, stale response');
}

(async()=>{
  const browser=await chromium.launch({headless:true});
  try {await webViewExamReader(browser);await application(browser,await school(browser),await homeExamTab(browser),await visibleExamPage(browser));}
  finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
