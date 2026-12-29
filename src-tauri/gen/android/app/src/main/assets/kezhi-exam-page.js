// Called by the saved school browser on the account's own HTTPS origin.
// Follow personal exam views and their read-only search controls only.
((year, semester, queried = false) => {
  const result = (state, extra = {}) => JSON.stringify({state, pageUrl:location.origin + location.pathname, ...extra});
  const compact = s => String(s || '').replace(/\s+/g,'').replace(/[：:＊*]/g,'');
  const label = e => compact(e.innerText || e.textContent || e.value || e.title);
  const visible = e => e.getClientRects().length > 0 && !e.hidden;
  const docs = [document];
  for (const d of docs) {
    for (const frame of d.querySelectorAll('iframe,frame')) {
      if (docs.length >= 12 || !visible(frame)) continue;
      try {
        const sub = frame.contentDocument;
        if (sub && sub.location.origin === location.origin && !docs.includes(sub)) docs.push(sub);
      } catch { /* cross-origin frames are outside this school connection */ }
    }
  }
  const personal = /^(?:学生个人|学生|个人|我的|本学期)?(?:考试安排(?:信息|表)?|考试信息|考试时间|考试日程|考场安排|考试计划|考试查询|考场查询)(?:查询|查看)?$/;
  const aliases = new Map([
    ['考试课程名称','课程名称'], ['考试科目名称','考试科目'], ['考试名称','考试科目'],
    ['考试日期时间','考试时间'], ['考试日期及时间','考试时间'], ['考试时间段','考试时段'],
    ['考试教室名称','考试教室'], ['考场地点','考试地点'], ['考场地址','考试地点'],
    ['考场座位号','座位号'], ['考试座位号','座位号'], ['座位号码','座位号'],
  ]);
  const fieldName = name => aliases.get(name) || name;
  const headerName = e => fieldName(label(e));
  const fields = /^(?:学年|学期|学年学期|课程名称|课程名|科目名称|考试课程|考试科目|科目|课程代码|课程号|课程编号|考试日期|日期|考试时间|考试时段|考试起止时间|开始时间|结束时间|开考时间|考试开始时间|考试结束时间|考场|考场名称|考试地点|考试教室|教室名称|地点|座位|座号|座位号|考试性质|考试类型|考试类别|考试场次|校区|校区名称)$/;
  const timeLabel = /^(考试时间|考试日期|考试时段|考试起止时间|开考时间|考试开始时间|开始时间)$/;
  const subjectLabel = /^(课程名称|课程名|科目名称|考试课程|考试科目|科目)$/;
  const hasHeaders = labels => labels.some(s=>subjectLabel.test(s)) && labels.some(s=>timeLabel.test(s))
    && labels.some(s=>/考试|考场|座位|开考/.test(s)) && !labels.some(s=>/^(学号|考生姓名|姓名|考号|准考证号)$/.test(s));
  const tables = [];
  let empty = false, budget = 38000;
  // Mobile portals often render one labelled set of fields per exam instead of a table.
  // Match complete, unambiguous cards only and never return free-form page text.
  function readCards(doc) {
    const groups = new Map();
    const blocks = doc.querySelectorAll('article,dl,.exam-card,.exam-item,.van-cell-group,.weui-panel,.mui-table-view-cell,[role=listitem],li');
    for (const block of Array.from(blocks).slice(0, 250)) {
      if (!visible(block) || block.closest('table,form,nav') || block.querySelector('table,input') ||
          block.textContent.length > 2000 || !/考试|考场|开考/.test(block.textContent)) continue;
      const values = new Map();
      let ambiguous = false;
      const lines = block.innerText.split(/[\r\n]+/).map(s=>s.trim()).filter(Boolean);
      for (let i=0;i<lines.length;i++) {
        const parts = lines[i].match(/^([^:：]{1,12})[:：]\s*(.*)$/);
        const name = fieldName(compact(parts ? parts[1] : lines[i]));
        if (/^(学号|考生姓名|姓名|考号|准考证号)$/.test(name)) { ambiguous=true; break; }
        if (!fields.test(name)) continue;
        const next = lines[i+1] || '';
        const value = parts?.[2] || (!/^[一-鿿 ]{1,12}[:：]/.test(next) && !fields.test(fieldName(compact(next))) ? next : '');
        if (!value) continue;
        if (values.has(name)) { ambiguous=true; break; }
        values.set(name,value.slice(0,220));
      }
      const headers=Array.from(values.keys());
      if (ambiguous || !hasHeaders(headers)) continue;
      const fingerprint=headers.join('|');
      if (!groups.has(fingerprint)) groups.set(fingerprint,{headers,rows:[]});
      const group=groups.get(fingerprint), row=Array.from(values.values());
      if (group.rows.some(r=>r.every((v,i)=>v===row[i]))) continue;
      budget-=row.join('').length;
      if (budget<0 || group.rows.length>=150 || groups.size>10) return false;
      group.rows.push(row);
    }
    tables.push(...groups.values());
    return true;
  }
  for (const doc of docs.slice().reverse()) {
    if (Array.from(doc.querySelectorAll('input[type=password]')).some(visible)) continue;
    const title = [doc.title, ...Array.from(doc.querySelectorAll('h1,h2,h3,.panel-title,.breadcrumb li:last-child'),label)].map(compact);
    const examPage = title.some(t=>t==='我的考试' || personal.test(t) || /考试安排|考试信息|考试查询|考场查询|考试时间查询/.test(t))
      || Array.from(doc.querySelectorAll('th')).some(th=>/^(考试时间|考试日期|考试地点|考场名称|考试科目)$/.test(headerName(th)));
    if (examPage) {
      const query = Array.from(doc.querySelectorAll('button,input[type=button],a.btn')).find(e=>visible(e) && /^(查询|搜索|检索|查询考试安排)$/.test(label(e)));
      const yearSelect = doc.querySelector('select#xnm,select[name=xnm],select[name=xn]');
      const termSelect = doc.querySelector('select#xqm,select[name=xqm],select[name=xq]');
      const choose = (sel,match) => {
        if (!sel) return 'ok';
        const option = Array.from(sel.options).find(o=>!o.disabled && match(o));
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
      if (Array.from(doc.querySelectorAll('[aria-busy=true],.ui-jqgrid .loading,.el-loading-mask')).some(visible)) return result('waiting');
      empty ||= /暂无(?:数据|记录|考试)|没有(?:查询到|符合条件的|相关)?(?:考试|记录|数据)|无考试安排/.test(compact(doc.body?.innerText));
    }
    const before=tables.length;
    for (const table of doc.querySelectorAll('table')) {
      if (!visible(table) || table.querySelector('table') || budget<=0 || tables.length>=10) continue;
      const rows=Array.from(table.rows).slice(0,150);
      let first=rows.slice(0,6).findIndex(r=>hasHeaders(Array.from(r.cells,headerName)));
      const split = table.closest('.ui-jqgrid,.el-table,.ant-table')?.querySelector('.ui-jqgrid-htable thead tr,.el-table__header thead tr,.ant-table-header tr');
      const header = first<0?split:rows[first];
      if (!header) continue;
      const labels=Array.from(header.cells,headerName);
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
  if (queried) return result('waiting');
  for (const doc of docs) {
    if (Array.from(doc.querySelectorAll('input[type=password]')).some(visible)) continue;
    const anchors=Array.from(doc.querySelectorAll('a,button,[role=menuitem],[data-url]'));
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
