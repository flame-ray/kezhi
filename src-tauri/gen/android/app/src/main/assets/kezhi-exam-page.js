// Called by the saved school browser on the account's own HTTPS origin.
// Follow personal exam views and their read-only search controls only.
((year, semester, queried = false, manual = false) => {
  // The host page may replace Map, Array.from or other globals with old utility libraries.
  const result = (state, extra = {}) => {
    extra.state = state;
    extra.pageUrl = location.origin + location.pathname;
    return JSON.stringify(extra);
  };
  function list(nodes, project) {
    const output = [];
    for (let i=0; i<nodes.length; i++) output.push(project ? project(nodes[i]) : nodes[i]);
    return output;
  }
  const compact = s => String(s || '').replace(/\s+/g,'').replace(/[：:＊*]/g,'');
  const label = e => compact(e.innerText || e.textContent || e.value || e.title);
  const visible = e => e.getClientRects().length > 0 && !e.hidden &&
    !e.closest('[aria-hidden=true]') && e.ownerDocument.defaultView.getComputedStyle(e).visibility === 'visible';
  const docs = [document];
  for (const d of docs) {
    for (const frame of list(d.querySelectorAll('iframe,frame'))) {
      if (docs.length >= 12 || !visible(frame)) continue;
      try {
        const sub = frame.contentDocument;
        if (sub && sub.location.origin === location.origin && !docs.includes(sub)) docs.push(sub);
      } catch { /* cross-origin frames are outside this school connection */ }
    }
  }
  const personal = /^(?:我的考试|(?:学生个人|学生|个人|我的|本学期|期末)?(?:考试安排(?:信息|表)?|考试信息|考试时间|考试日程|考场安排|考试计划|考试查询|考场查询)(?:查询|查看)?)$/;
  const aliases = [
    ['考试课程名称','课程名称'], ['考试科目名称','考试科目'], ['考试名称','考试科目'],
    ['考试日期时间','考试时间'], ['考试日期及时间','考试时间'], ['考试时间段','考试时段'],
    ['考试教室名称','考试教室'], ['考场地点','考试地点'], ['考场地址','考试地点'],
    ['考场座位号','座位号'], ['考试座位号','座位号'], ['座位号码','座位号'],
  ];
  const fieldName = name => {
    const alias = aliases.find(pair => pair[0] === name);
    return alias ? alias[1] : name;
  };
  const headerName = e => fieldName(label(e));
  const fields = /^(?:学年|学期|学年学期|课程名称|课程名|科目名称|考试课程|考试科目|科目|课程代码|课程号|课程编号|考试日期|日期|考试时间|考试时段|考试起止时间|开始时间|结束时间|开考时间|考试开始时间|考试结束时间|考场|考场名称|考试地点|考试教室|教室名称|地点|座位|座号|座位号|考试性质|考试类型|考试类别|考试场次|校区|校区名称)$/;
  const timeLabel = /^(考试时间|考试日期|考试时段|考试起止时间|开考时间|考试开始时间|开始时间)$/;
  const subjectLabel = /^(课程名称|课程名|科目名称|考试课程|考试科目|科目)$/;
  const hasHeaders = labels => labels.some(s=>subjectLabel.test(s)) && labels.some(s=>timeLabel.test(s))
    && labels.some(s=>/考试|考场|座位|开考/.test(s)) && !labels.some(s=>/^(学号|考生姓名|姓名|考号|准考证号)$/.test(s));
  const tables = [];
  let empty = false, budget = 38000;
  // Zhengfang's home page pairs 成绩 and 考试. A bare 考试 link elsewhere
  // may start an online exam. Only switch tabs in this local grades panel.
  const tabControls = 'a,button,[role=tab],li,span,div,dt,td';
  function isSelected(tab) {
    // An active dashboard panel may contain both tabs. Only the control or its item is relevant.
    const selected = '.active,.selected,[aria-selected=true],[aria-current=true]';
    const parent = tab.parentElement && tab.parentElement.closest('li,[role=tab]');
    return tab.matches(selected) || !!(parent && parent.matches(selected));
  }
  function localPanel(tab) {
    const id = tab.getAttribute('aria-controls') || '';
    const ref = tab.dataset.target || tab.dataset.bsTarget || (id ? '#'+id : tab.getAttribute('href') || '');
    return ref.startsWith('#') && ref.length>1 ? tab.ownerDocument.getElementById(ref.slice(1)) : null;
  }
  function homeTab(doc) {
    for (const item of doc.querySelectorAll(tabControls)) {
      if (item.textContent.length>40 || compact(item.textContent)!=='考试' || !visible(item)) continue;
      const tab = item.closest('a,button,[role=tab]') || item.querySelector('a,button,[role=tab]') || item;
      if (label(tab)!=='考试' || !visible(tab) || tab.disabled || tab.closest('[aria-disabled=true]')) continue;
      // Some home pages enclose the entire dashboard in a form. Do not activate submit controls.
      if ((tab.form && tab.type!=='button') || tab.hasAttribute('download') || tab.hasAttribute('formaction') ||
          tab.getAttribute('target') || [tab.dataset.url,tab.dataset.href,tab.dataset.target,tab.dataset.bsTarget]
            .some(url=>url && !url.startsWith('#'))) continue;
      const href = (tab.getAttribute('href') || '').trim();
      if (href && !/^(?:#[\w:.-]*|javascript:\s*(?:void\s*\(\s*0\s*\))?\s*;?)$/i.test(href)) continue;
      for (let group=tab.parentElement,depth=0;group && group!==doc.body && depth<6;group=group.parentElement,depth++) {
        if (group.textContent.length>260) break;
        const grade = list(group.querySelectorAll(tabControls)).find(e=>visible(e) && label(e)==='成绩');
        if (!grade) continue;
        const gradeTab = grade.closest('a,button,[role=tab]') || grade.querySelector('a,button,[role=tab]') || grade;
        const target = localPanel(tab);
        if (target && target.contains(group)) break;
        return {tab,group,target,gradeTab,grades:localPanel(gradeTab)};
      }
    }
  }

  // Find the nearest list associated with this tab, even if headings and
  // content have different wrapper depths or are separated by a toolbar.
  function homePanel({group,target,grades}) {
    if (target && visible(target)) return target;
    for (let parent=group.parentElement; parent && parent!==group.ownerDocument.body; parent=parent.parentElement) {
      const panes = list(parent.querySelectorAll('.tab-pane,[role=tabpanel]')).filter(p=>
        p!==grades && visible(p) && !p.contains(group) && (group.compareDocumentPosition(p)&4));
      const active = panes.find(p=>p.matches('.active,[aria-selected=true]'));
      if (active || panes.length===1) return active || panes[0];
      if (parent.matches('section,.panel,.card')) break;
    }
    return null;
  }

  function parseHomeLine(value) {
    if (!value || value.length > 520) return;
    const text = value.normalize('NFKC').replace(/[\u200b\ufeff]/g,'').replace(/\s+/g,' ').trim()
      .replace(/[‐‑–—−]/g,'-').replace(/\s*([:-])\s*/g,'$1');
    if (/(?:\.\.\.|学号|准考证号|考生姓名)/.test(text)) return;
    // Anchor on the date and parenthesized time range. Both names and rooms can contain hyphens.
    const match = text.match(/^(20\d\d-20\d\d-[12])-(.{1,160}?)-(20\d\d-\d{1,2}-\d{1,2})\s*\(\s*(\d{1,2}:\d\d)\s*[-~至]\s*(\d{1,2}:\d\d)\s*\)(?:-(.{0,200}))?$/);
    if (!match || /20\d\d-20\d\d-[12]-/.test(match[2]+(match[6] || ''))) return;
    return [match[1], match[2].trim(), match[3]+'('+match[4]+'-'+match[5]+')', match[6] || ''];
  }

  function readHomePanel(panel, pair) {
    if (!panel || panel.matches('[aria-busy=true]')) return;
    const rows = [];
    const add = row => {
      if (!row || rows.length>150 || budget<0 || rows.some(r=>r.every((value,i)=>value===row[i]))) return;
      budget -= row.join('').length;
      rows.push(row);
    };
    // Only complete timetable lines leave the page. Never export body text or
    // student rosters, even when the list is outside the expected tab panel.
    const candidates = 'li,[role=listitem],p,dd,td,a,[title],[aria-label],div,span,pre';
    const nodes = panel.querySelectorAll(candidates);
    for (let index=-1; index<nodes.length && index<4000; index++) {
      const node = index===-1 ? panel : nodes[index];
      if (pair && (!(pair.group.compareDocumentPosition(node)&4) || pair.group.contains(node) ||
          (pair.grades && pair.grades.contains(node)))) continue;
      if (node.closest('nav,[hidden],[aria-hidden=true],[aria-busy=true],.nav-tabs,[role=tablist],.messages,.notice,.grades')) continue;
      if (node.childElementCount > 35 || node.querySelector('li,tr,p,[role=listitem],ul,ol,table,form')) continue;
      const text = node.textContent || '';
      const full = node.getAttribute('title') || node.getAttribute('aria-label') || '';
      if ((!/20\d\d/.test(text) && !/20\d\d/.test(full)) || !visible(node)) continue;
      const container = node.closest('table,ul,ol,dl,[role=list],.tab-pane,[role=tabpanel]');
      if (container && /学号|准考证号|考生姓名/.test(container.innerText)) continue;
      const tr = node.closest('tr');
      if (tr && tr.cells.length>1) continue;
      const section = node.closest('section,.panel,.card');
      const heading = section && section.querySelector('h1,h2,h3,h4,.panel-title');
      if (heading && /^(?:消息|通知|成绩|公告|成绩单|成绩查询)$/.test(label(heading))) continue;
      const value = node.innerText || text;
      const row = parseHomeLine(full) || parseHomeLine(value);
      if (row) add(row);
      else if (value.length<=38000 && /[\r\n]/.test(value)) {
        for (const line of value.split(/[\r\n]+/).slice(0,151)) add(parseHomeLine(line));
      }
    }
    if (budget<0 || rows.length>150) return result('limit');
    if (rows.length) return result('ready',{tables:[{headers:['学年学期','课程名称','考试时间','考试地点'],rows}]});
  }

  for (const doc of docs.slice().reverse()) {
    if (!doc.body || list(doc.querySelectorAll('input[type=password]')).some(visible)) continue;
    const pair = homeTab(doc);
    if (pair) {
      const {tab,group,gradeTab} = pair;
      const selected = isSelected(tab);
      if (!manual && !group.dataset.kezhiExamAt) {
        group.dataset.kezhiExamAt = String(Date.now());
        if (!selected) {
          tab.scrollIntoView({block:'center',behavior:'auto'});
          tab.click();
          return result('exam-tab');
        }
      }
      const panel = homePanel(pair);
      const gradesActive = !selected && isSelected(gradeTab);
      const home = gradesActive ? null : readHomePanel(panel) || readHomePanel(doc.body,pair);
      if (home) return home;
      if (manual) continue;
      if (Date.now()-Number(group.dataset.kezhiExamAt) < 4500) return result('exam-tab');
      if (!gradesActive && panel && /^(暂无(相关)?(数据|记录|考试(安排)?)|没有(查询到|相关)?(考试|记录|数据)|无考试安排)[！!。]?$/.test(compact(panel.innerText)))
        return result('empty',{tables:[]});
    } else if (manual || location.hostname==='jwgl.ndnu.edu.cn' ||
               list(doc.querySelectorAll('h1,h2,h3,.panel-title')).some(e=>personal.test(label(e)))) {
      // A standalone list or an explicitly selected page may have no tab strip.
      const home = readHomePanel(doc.body);
      if (home) return home;
    }
  }

  // Mobile portals often render one labelled set of fields per exam instead of a table.
  // Match complete, unambiguous cards only and never return free-form page text.
  function readCards(doc) {
    const groups = [];
    const blocks = doc.querySelectorAll('article,dl,.exam-card,.exam-item,.van-cell-group,.weui-panel,.mui-table-view-cell,[role=listitem],li');
    for (const block of list(blocks).slice(0, 250)) {
      if (!visible(block) || block.closest('table,form,nav') || block.querySelector('table,input') ||
          block.textContent.length > 2000 || !/考试|考场|开考/.test(block.textContent)) continue;
      const headers = [], row = [];
      let ambiguous = false;
      const lines = block.innerText.split(/[\r\n]+/).map(s=>s.trim()).filter(Boolean);
      for (let i=0;i<lines.length;i++) {
        const parts = lines[i].match(/^([^:：]{1,12})[:：]\s*(.*)$/);
        const name = fieldName(compact(parts ? parts[1] : lines[i]));
        if (/^(学号|考生姓名|姓名|考号|准考证号)$/.test(name)) { ambiguous=true; break; }
        if (!fields.test(name)) continue;
        const next = lines[i+1] || '';
        const value = (parts && parts[2]) || (!/^[一-鿿 ]{1,12}[:：]/.test(next) && !fields.test(fieldName(compact(next))) ? next : '');
        if (!value) continue;
        if (headers.indexOf(name)>=0) { ambiguous=true; break; }
        headers.push(name);
        row.push(value.slice(0,220));
      }
      if (ambiguous || !hasHeaders(headers)) continue;
      const fingerprint=headers.join('|');
      let group=groups.find(g=>g.headers.join('|')===fingerprint);
      if (!group) { group={headers,rows:[]}; groups.push(group); }
      if (group.rows.some(r=>r.every((v,i)=>v===row[i]))) continue;
      budget-=row.join('').length;
      if (budget<0 || group.rows.length>=150 || groups.length>10) return false;
      group.rows.push(row);
    }
    for (const group of groups) tables.push(group);
    return true;
  }
  for (const doc of docs.slice().reverse()) {
    if (list(doc.querySelectorAll('input[type=password]')).some(visible)) continue;
    const title = [doc.title].concat(list(doc.querySelectorAll('h1,h2,h3,.panel-title,.breadcrumb li:last-child'),label)).map(compact);
    const examPage = title.some(t=>t==='我的考试' || personal.test(t) || /考试安排|考试信息|考试查询|考场查询|考试时间查询/.test(t))
      || list(doc.querySelectorAll('th')).some(th=>/^(考试时间|考试日期|考试地点|考场名称|考试科目)$/.test(headerName(th)));
    if (examPage && !manual) {
      const query = list(doc.querySelectorAll('button,input[type=button],a.btn')).find(e=>visible(e) && /^(查询|搜索|检索|查询考试安排)$/.test(label(e)));
      const yearSelect = doc.querySelector('select#xnm,select[name=xnm],select[name=xn]');
      const termSelect = doc.querySelector('select#xqm,select[name=xqm],select[name=xq]');
      const choose = (sel,match) => {
        if (!sel) return 'ok';
        const option = list(sel.options).find(o=>!o.disabled && match(o));
        if (!option) return sel.options.length > 1 ? 'term' : 'waiting';
        if (option.selected) return 'ok';
        if (!query || sel.disabled || sel.dataset.kezhiChosen) return 'term';
        sel.dataset.kezhiChosen = '1';
        sel.value = option.value;
        sel.dispatchEvent(new Event('change',{bubbles:true}));
        return 'waiting';
      };
      const academic = choose(yearSelect,o=>String(year)===o.value || compact(o.text).startsWith(String(year)));
      if (academic !== 'ok') return result(academic);
      const term = choose(termSelect,o=>{
        const text = compact(o.text);
        const match = text.match(/^(?:第)?([一二12])(?:学期)?$/);
        return match ? (semester===1 ? /[一1]/ : /[二2]/).test(match[1])
          : [String(semester),semester===1?'3':'12'].includes(o.value) && !/全部|请选择/.test(text);
      });
      if (term !== 'ok') return result(term);
      // A fresh document after a form navigation has lost its dataset flags.
      // The native session also records a single search across navigations.
      if (query && !queried && !query.dataset.kezhiRead) {
        if (query.disabled) return result('waiting');
        query.dataset.kezhiRead='1';
        query.click();
        return result('queried');
      }
      if (list(doc.querySelectorAll('[aria-busy=true],.ui-jqgrid .loading,.el-loading-mask')).some(visible)) return result('waiting');
      empty = empty || /暂无(?:数据|记录|考试)|没有(?:查询到|符合条件的|相关)?(?:考试|记录|数据)|无考试安排/.test(compact(doc.body && doc.body.innerText));
    }
    const before=tables.length;
    for (const table of list(doc.querySelectorAll('table'))) {
      if (!visible(table) || table.querySelector('table') || budget<=0 || tables.length>=10) continue;
      const rows=list(table.rows).slice(0,150);
      let first=rows.slice(0,6).findIndex(r=>hasHeaders(list(r.cells,headerName)));
      const grid = table.closest('.ui-jqgrid,.el-table,.ant-table');
      const split = grid && grid.querySelector('.ui-jqgrid-htable thead tr,.el-table__header thead tr,.ant-table-header tr');
      const header = first<0?split:rows[first];
      if (!header) continue;
      const labels=list(header.cells,headerName);
      if (!hasHeaders(labels) || labels.length>60) continue;
      const columns=labels.map((name,i)=>fields.test(name)?i:-1).filter(i=>i>=0);
      const body=[];
      for (const row of rows.slice(first+1)) {
        if (!visible(row) || row.classList.contains('jqgfirstrow') || row.cells.length!==labels.length) continue;
        const cells=columns.map(i=>(row.cells[i].innerText||'').trim().slice(0,220));
        if (!cells.some(Boolean)) continue;
        budget-=cells.join('').length;
        if (budget<0) return result('limit');
        body.push(cells);
      }
      if (body.length) tables.push({headers:columns.map(i=>labels[i]),rows:body});
    }
    if (examPage && tables.length===before && !readCards(doc)) return result('limit');
  }
  if (tables.length) return result('ready',{tables});
  if (empty) return result('empty',{tables:[]});
  if (manual || queried) return result('waiting');
  for (const doc of docs) {
    if (list(doc.querySelectorAll('input[type=password]')).some(visible)) continue;
    const anchors=list(doc.querySelectorAll('a,button,[role=menuitem],[data-url]'));
    const menu=anchors.find(e=>personal.test(label(e)) && !e.closest('form,table') && !e.disabled);
    if (menu) {
      const href=menu.getAttribute('data-url') || menu.getAttribute('data-href') || menu.getAttribute('href');
      if (href && !/^(javascript:|#$)/i.test(href)) {
        try {
          const link=new URL(href,doc.baseURI);
          if (link.origin===location.origin && !link.username && !link.password && link.href!==doc.location.href)
            return result('link',{url:link.href});
        } catch { /* wait for a complete link */ }
      } else if (!menu.dataset.kezhiRead) { menu.dataset.kezhiRead='1'; menu.click(); }
    } else {
      const group=anchors.find(e=>/^(信息查询|查询服务|考试管理)$/.test(label(e)) && !e.closest('form,table') && !e.dataset.kezhiRead);
      if (group && (!group.href || /^(javascript:|#)/i.test(group.getAttribute('href') || '') || group.origin===location.origin)) {
        group.dataset.kezhiRead='1';
        group.click();
      }
    }
  }
  return result('waiting');
})
