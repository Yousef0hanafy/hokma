/**
 * LMS Interactive Content — Main Application
 * -------------------------------------------
 * Renders screens dynamically from window.LMS_CONTENT.
 * Screens: cover → 6 slide interactions → final assessment (10 MCQs) → results
 *
 * Interactions implemented:
 *   - Flashcards  (Slide 1)
 *   - Process Steps (Slide 2)
 *   - Tabs        (Slide 3)
 *   - Classification Activity (Slide 4)
 *   - Accordion   (Slide 5)
 *   - Scenario-Based Question (Slide 6)
 *   - MCQ         (every slide + final assessment)
 *   - Reflection prompts (every slide)
 *
 * Tracks: completion, score, current screen, per-slide answers.
 * Persists via SCORM suspend_data; falls back to localStorage in standalone mode.
 */

(function () {
  'use strict';

  const CONTENT = window.LMS_CONTENT;
  if (!CONTENT) { console.error('LMS_CONTENT not loaded'); return; }

  // ---------- State ----------
  const state = {
    currentScreen: 0,            // 0 = cover, 1..6 = slides, 7 = final intro, 8..17 = questions, 18 = results
    slidesCompleted: [false, false, false, false, false, false],
    slideAnswers: {},            // slide_number -> selected option index
    classificationAnswers: {},   // slide 4 item n -> 'gov' | 'comp'
    assessmentAnswers: {},       // q index -> selected option index
    assessmentScore: null,
    reflections: {},             // screen id -> text
  };

  // Screen plan
  const SCREENS = [
    { type: 'cover' },
    ...CONTENT.slides.map(s => ({ type: 'slide', slide: s })),
    { type: 'assessment-intro' },
    ...CONTENT.final_assessment.questions.map((q, i) => ({ type: 'assessment-q', q, qIndex: i })),
    { type: 'results' },
  ];

  const TOTAL_SCREENS = SCREENS.length;

  // ---------- DOM refs ----------
  const $main = document.getElementById('screen-container');
  const $prev = document.getElementById('prev-btn');
  const $next = document.getElementById('next-btn');
  const $indicator = document.getElementById('screen-indicator');
  const $progressFill = document.getElementById('progress-fill');
  const $navDots = document.getElementById('nav-dots');
  const $scoreDisplay = document.getElementById('score-display');
  const $toast = document.getElementById('toast');

  // ---------- Init ----------
  function init() {
    window.ScormApi.init();
    loadState();
    buildNavDots();
    bindNav();
    renderScreen();
    updateHeader();
    // Mark lesson as in-progress
    if (window.ScormApi.getStatus() === 'not attempted') {
      window.ScormApi.setStatus('incomplete');
    }
  }

  // ---------- Persistence ----------
  function saveState() {
    const payload = {
      cs: state.currentScreen,
      sc: state.slidesCompleted,
      sa: state.slideAnswers,
      ca: state.classificationAnswers,
      aa: state.assessmentAnswers,
      as: state.assessmentScore,
      rf: state.reflections,
    };
    window.ScormApi.setSuspendData(payload);
  }
  function loadState() {
    try {
      const raw = window.ScormApi.getSuspendData();
      if (!raw) return;
      const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
      Object.assign(state, {
        currentScreen: data.cs || 0,
        slidesCompleted: data.sc || state.slidesCompleted,
        slideAnswers: data.sa || {},
        classificationAnswers: data.ca || {},
        assessmentAnswers: data.aa || {},
        assessmentScore: data.as != null ? data.as : null,
        reflections: data.rf || {},
      });
      if (state.currentScreen >= TOTAL_SCREENS) state.currentScreen = 0;
    } catch (e) { console.warn('loadState failed', e); }
  }

  // ---------- Navigation ----------
  function bindNav() {
    $prev.addEventListener('click', goPrev);
    $next.addEventListener('click', goNext);
    document.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft') goNext();    // RTL: left arrow = forward
      if (e.key === 'ArrowRight') goPrev();   // RTL: right arrow = back
    });
  }
  function goPrev() {
    if (state.currentScreen > 0) {
      state.currentScreen--;
      renderScreen();
      updateHeader();
      saveState();
      scrollMainTop();
    }
  }
  function goNext() {
    // Block forward on slides until interaction is done
    if (isScreenBlocked(state.currentScreen)) {
      showToast('يرجى إكمال النشاط أولاً للمتابعة.', 'warning');
      return;
    }
    if (state.currentScreen < TOTAL_SCREENS - 1) {
      state.currentScreen++;
      renderScreen();
      updateHeader();
      saveState();
      scrollMainTop();
    }
  }
  function isScreenBlocked(idx) {
    const s = SCREENS[idx];
    if (!s) return false;
    if (s.type === 'slide') {
      // Must answer the slide's MCQ to proceed
      return state.slideAnswers[s.slide.slide_number] === undefined;
    }
    if (s.type === 'assessment-q') {
      // Must answer current question to proceed (but last question goes to results)
      return state.assessmentAnswers[s.qIndex] === undefined;
    }
    return false;
  }
  function scrollMainTop() {
    $main.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function buildNavDots() {
    $navDots.innerHTML = '';
    // Show condensed dots: cover, 6 slides, assessment, results
    const dotIndexes = [0, 1, 2, 3, 4, 5, 6, 7, TOTAL_SCREENS - 1];
    dotIndexes.forEach((idx, i) => {
      const dot = document.createElement('button');
      dot.className = 'nav-dot';
      dot.type = 'button';
      dot.setAttribute('aria-label', `الانتقال إلى الشاشة ${i + 1}`);
      dot.addEventListener('click', () => {
        // Allow jumping back to any completed screen, or forward only if not blocked
        if (idx <= state.currentScreen || !isScreenBlocked(state.currentScreen)) {
          // Allow backward jumps freely; forward only if current is done
          if (idx < state.currentScreen) {
            state.currentScreen = idx;
            renderScreen();
            updateHeader();
            saveState();
            scrollMainTop();
          } else if (idx === state.currentScreen) {
            // no-op
          } else {
            // forward jump — only allowed if all in between are done
            let canJump = true;
            for (let i = state.currentScreen; i < idx; i++) {
              if (isScreenBlocked(i)) { canJump = false; break; }
            }
            if (canJump) {
              state.currentScreen = idx;
              renderScreen();
              updateHeader();
              saveState();
              scrollMainTop();
            } else {
              showToast('أكمل الشاشات الحالية أولاً.', 'warning');
            }
          }
        }
      });
      $navDots.appendChild(dot);
    });
  }
  function updateNavDots() {
    const dots = $navDots.querySelectorAll('.nav-dot');
    const dotIndexes = [0, 1, 2, 3, 4, 5, 6, 7, TOTAL_SCREENS - 1];
    dots.forEach((dot, i) => {
      const idx = dotIndexes[i];
      dot.classList.toggle('active', idx === state.currentScreen);
      // Mark as completed if it's a slide that's been answered
      let done = false;
      if (idx === 0) done = state.currentScreen > 0;
      else if (idx >= 1 && idx <= 6) done = state.slidesCompleted[idx - 1];
      else if (idx === 7) done = Object.keys(state.assessmentAnswers).length > 0;
      else if (idx === TOTAL_SCREENS - 1) done = state.assessmentScore !== null;
      dot.classList.toggle('completed', done);
    });
  }

  function updateHeader() {
    $indicator.textContent = `${state.currentScreen + 1} / ${TOTAL_SCREENS}`;
    const pct = (state.currentScreen / (TOTAL_SCREENS - 1)) * 100;
    $progressFill.style.width = `${pct}%`;
    updateNavDots();

    // Score display
    if (state.assessmentScore !== null) {
      $scoreDisplay.textContent = `الدرجة: ${state.assessmentScore}/${CONTENT.final_assessment.questions.length}`;
    } else {
      const answered = Object.keys(state.assessmentAnswers).length;
      if (answered > 0) {
        $scoreDisplay.textContent = `مجاب: ${answered}/${CONTENT.final_assessment.questions.length}`;
      } else {
        $scoreDisplay.textContent = '';
      }
    }

    // Prev/Next disabled states
    $prev.disabled = state.currentScreen === 0;
    const isLast = state.currentScreen === TOTAL_SCREENS - 1;
    $next.disabled = isLast;
    if (isLast) {
      $next.querySelector('.nav-label').textContent = 'اكتمل';
    } else if (isScreenBlocked(state.currentScreen)) {
      $next.querySelector('.nav-label').textContent = 'محظور';
    } else {
      $next.querySelector('.nav-label').textContent = 'التالي';
    }
  }

  // ---------- Toast ----------
  let toastTimer = null;
  function showToast(msg, type) {
    $toast.textContent = msg;
    $toast.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $toast.classList.remove('show'); }, 2400);
  }

  // ---------- Screen Renderer ----------
  function renderScreen() {
    const s = SCREENS[state.currentScreen];
    $main.innerHTML = '';
    if (s.type === 'cover') renderCover();
    else if (s.type === 'slide') renderSlide(s.slide);
    else if (s.type === 'assessment-intro') renderAssessmentIntro();
    else if (s.type === 'assessment-q') renderAssessmentQuestion(s.q, s.qIndex);
    else if (s.type === 'results') renderResults();
  }

  // ---------- Cover ----------
  function renderCover() {
    const div = document.createElement('div');
    div.className = 'screen-card cover-screen';
    const studentName = window.ScormApi.getStudentName();
    div.innerHTML = `
      <div class="cover-title">${escapeHtml(CONTENT.course.title)}</div>
      <div class="cover-subtitle">${escapeHtml(CONTENT.course.subtitle)}</div>
      <div class="cover-tagline">محتوى تعليمي تفاعلي للتعلم الذاتي عبر نظام إدارة التعلم (LMS)</div>
      <div class="cover-meta">
        <span class="cover-meta-chip">الإصدار ${escapeHtml(CONTENT.course.version)}</span>
        <span class="cover-meta-chip">المدة: ${CONTENT.course.estimated_duration_minutes} دقيقة</span>
        <span class="cover-meta-chip">الجمهور: ${escapeHtml(CONTENT.course.audience)}</span>
        <span class="cover-meta-chip">نسبة الاجتياز: ${CONTENT.final_assessment.passing_score_percent}٪</span>
      </div>
      ${studentName ? `<p style="margin-bottom:18px;font-size:14px;color:var(--muted);">مرحباً، <strong>${escapeHtml(studentName)}</strong></p>` : ''}
      <div class="cover-objectives">
        <h3>الأهداف التعليمية للمقرر</h3>
        <ol>${CONTENT.course_objectives.map(o => `<li>${escapeHtml(o)}</li>`).join('')}</ol>
      </div>
      <button class="cover-start-btn" id="start-btn" type="button">ابدأ التعلّم</button>
    `;
    $main.appendChild(div);
    document.getElementById('start-btn').addEventListener('click', goNext);
  }

  // ---------- Slide (dispatches by interaction_type) ----------
  function renderSlide(s) {
    const wrap = document.createElement('div');
    wrap.className = 'screen-card';

    // Header
    const header = document.createElement('div');
    header.innerHTML = `
      <span class="eyebrow">الشريحة ${s.slide_number}</span>
      <h2 class="screen-title">${escapeHtml(s.original_title)}</h2>
      <div class="objective-box">
        <strong>الهدف التعليمي</strong>
        ${escapeHtml(s.learning_objective)}
      </div>
    `;
    wrap.appendChild(header);

    // Interaction-specific body
    const interactionWrap = document.createElement('div');
    interactionWrap.className = 'interaction-body';
    switch (s.interaction_type) {
      case 'Flash Cards':            renderFlashcards(s, interactionWrap); break;
      case 'Process Steps':          renderProcessSteps(s, interactionWrap); break;
      case 'Tabs':                   renderTabs(s, interactionWrap); break;
      case 'Classification Activity':renderClassification(s, interactionWrap); break;
      case 'Accordion':              renderAccordion(s, interactionWrap); break;
      case 'Scenario-Based Question':renderScenario(s, interactionWrap); break;
      default:                       renderFallback(s, interactionWrap);
    }
    wrap.appendChild(interactionWrap);

    // MCQ assessment
    const mcqWrap = document.createElement('div');
    mcqWrap.className = 'mcq-section';
    mcqWrap.innerHTML = `<div class="section-h">اختبار سريع</div>`;
    renderMCQ(s.assessment, mcqWrap, {
      answerKey: 'slide_' + s.slide_number,
      onSelect: (idx, correctIdx) => {
        state.slideAnswers[s.slide_number] = idx;
        if (idx === correctIdx) {
          state.slidesCompleted[s.slide_number - 1] = true;
        } else {
          state.slidesCompleted[s.slide_number - 1] = true; // count as completed even if wrong
        }
        saveState();
        updateHeader();
      },
      storedAnswer: state.slideAnswers[s.slide_number],
    });
    wrap.appendChild(mcqWrap);

    // Reflection prompt
    const refl = document.createElement('div');
    refl.className = 'reflection-box';
    renderReflection(refl, {
      prompt: getReflectionPrompt(s.slide_number),
      screenId: 'slide_' + s.slide_number,
      storedText: state.reflections['slide_' + s.slide_number] || '',
    });
    wrap.appendChild(refl);

    $main.appendChild(wrap);
  }

  // ---------- Reflection prompts ----------
  function getReflectionPrompt(slideN) {
    const map = {
      1: 'فكّر في منشأتك أو مؤسستك: أيّ من المكونات الستة تراه الأكثر رسوخاً؟ وأيّها يحتاج إلى تطوير؟',
      2: 'حدّد خطوة واحدة من خطوات بناء الإطار الست تشعر أنها تُهمَل عادةً في مؤسساتك السابقة. ما الأثر الذي ترتب على ذلك؟',
      3: 'صف موقفاً عملياً شهدت فيه تكاملاً ناجحاً بين الحوكمة والامتثال (أو فشلاً في هذا التكامل). ما الدرس المستفاد؟',
      4: 'فكّر في قرار تنظيمي اتخذته أو شهدته مؤخراً. هل كان قرار حوكمة أم إجراء امتثال؟ ما الذي جعله كذلك؟',
      5: 'هل سبق أن واجهت موقفاً يثير شكاً في تضارب المصالح؟ كيف تصرفت؟ وما الذي تتمنى لو فعلته بشكل مختلف؟',
      6: 'اقترح آليتين مؤسسيتين إضافيتين تضمنان أن الإفصاح عن تضارب المصالح لا يبقى شكلياً بل يُترجم إلى ممارسة فعّالة.',
    };
    return map[slideN] || 'ما أهم فكرة تستخلصها من هذه الشريحة؟';
  }

  function renderReflection(container, opts) {
    container.innerHTML = `
      <div class="reflection-label">نشاط تأمّلي</div>
      <div class="reflection-prompt">${escapeHtml(opts.prompt)}</div>
      <textarea class="reflection-textarea" id="refl-text" placeholder="اكتب تأمّلك هنا...">${escapeHtml(opts.storedText || '')}</textarea>
      <button class="reflection-save" id="refl-save" type="button">حفظ التأمّل</button>
    `;
    const ta = container.querySelector('#refl-text');
    const btn = container.querySelector('#refl-save');
    btn.addEventListener('click', () => {
      const text = ta.value.trim();
      state.reflections[opts.screenId] = text;
      saveState();
      showToast(text ? 'تم حفظ تأمّلك.' : 'تم مسح التأمّل.', 'success');
    });
  }

  // ---------- Interaction: Flashcards ----------
  function renderFlashcards(s, container) {
    container.innerHTML = `
      <p class="intro-text">${escapeHtml(s.content.intro)}</p>
      <div class="flashcards-grid" id="fc-grid"></div>
      <p class="flashcard-hint">انقر على البطاقة لقلبها</p>
    `;
    const grid = container.querySelector('#fc-grid');
    s.content.sections.forEach((sec, i) => {
      const card = document.createElement('div');
      card.className = 'flashcard';
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', `بطاقة ${i + 1}: ${sec.heading}. انقر للقلب.`);
      card.innerHTML = `
        <div class="flashcard-inner">
          <div class="flashcard-face flashcard-front">
            <span class="fc-label">المفهوم ${i + 1}</span>
            <span class="fc-term">${escapeHtml(sec.heading)}</span>
          </div>
          <div class="flashcard-face flashcard-back">
            <div class="fc-body">${escapeHtml(sec.body)}</div>
          </div>
        </div>
      `;
      card.addEventListener('click', () => card.classList.toggle('flipped'));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          card.classList.toggle('flipped');
        }
      });
      grid.appendChild(card);
    });
    if (s.content.closing) {
      const close = document.createElement('p');
      close.className = 'intro-text';
      close.style.marginTop = '14px';
      close.style.fontStyle = 'italic';
      close.style.color = 'var(--muted)';
      close.textContent = s.content.closing;
      container.appendChild(close);
    }
  }

  // ---------- Interaction: Process Steps ----------
  function renderProcessSteps(s, container) {
    container.innerHTML = `
      <p class="intro-text">${escapeHtml(s.content.intro)}</p>
      ${s.content.components_block ? `
        <div class="section-h">${escapeHtml(s.content.components_block.heading)}</div>
        <ul class="bullets" style="list-style:none;padding:0;margin-bottom:14px;">
          ${s.content.components_block.items.map(it => `
            <li style="display:flex;gap:8px;align-items:flex-start;margin-bottom:6px;font-size:14px;line-height:1.6;">
              <span style="color:var(--accent);font-weight:700;">◆</span>
              <span>${escapeHtml(it)}</span>
            </li>
          `).join('')}
        </ul>
      ` : ''}
      ${s.content.steps_block ? `
        <div class="section-h">${escapeHtml(s.content.steps_block.heading)}</div>
        <div class="steps-list" id="steps-list"></div>
      ` : ''}
      ${s.content.closing ? `<p class="intro-text" style="margin-top:14px;font-style:italic;color:var(--muted);">${escapeHtml(s.content.closing)}</p>` : ''}
    `;
    if (s.content.steps_block) {
      const list = container.querySelector('#steps-list');
      s.content.steps_block.items.forEach((stepText, i) => {
        const item = document.createElement('div');
        item.className = 'step-item';
        item.innerHTML = `
          <div class="step-header" role="button" tabindex="0" aria-expanded="false">
            <div class="step-number">${i + 1}</div>
            <div class="step-title">${escapeHtml(stepText)}</div>
            <span class="step-chevron">▼</span>
          </div>
          <div class="step-body">
            <div class="step-body-inner">${escapeHtml(getStepElaboration(s.slide_number, i))}</div>
          </div>
        `;
        const header = item.querySelector('.step-header');
        const toggle = () => {
          item.classList.toggle('expanded');
          header.setAttribute('aria-expanded', item.classList.contains('expanded'));
        };
        header.addEventListener('click', toggle);
        header.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
        });
        list.appendChild(item);
      });
    }
  }

  function getStepElaboration(slideN, stepIdx) {
    // Per-slide elaboration table for Process Steps (slide 2)
    if (slideN === 2) {
      const elab = [
        'تُمثّل القيم والأهداف المرجعية التي تنبثق منها كل السياسات والقرارات اللاحقة. بدونها تصبح القرارات مفككة وغير متسقة مع رسالة المنشأة.',
        'السياسات تُترجم القيم إلى التزامات واضحة، وآليات الامتثال تضمن أن هذه الالتزامات تُختبر فعلياً ولا تبقى نصاً مكتوباً.',
        'تشمل تحديد من يحاسب من، وعبر أي قنوات، وبأي دورية. هيكل المساءلة الضعيف يُفقد القرارات مصداقيتها حتى لو كانت صحيحة.',
        'البيانات الصحية أصل من أصول المنشأة؛ إدارتها بمسؤولية تعني ضمان السرية والجودة والتوافر في الوقت المناسب لصنع القرار.',
        'يشمل الاستقطاب والتهيئة والتقييم والتطوير. الموارد البشرية هي حامل الحوكمة؛ ضعفها يفرغ الإطار من مضمونه.',
        'التدريب المستمر يبني الوعي، والتقييم الدوري يكشف الفجوات. بدون هاتين الخطوتين يتحول الإطار إلى وثيقة جامدة.',
      ];
      return elab[stepIdx] || 'خطوة أساسية في بناء إطار الحوكمة.';
    }
    return 'خطوة أساسية في هذه العملية.';
  }

  // ---------- Interaction: Tabs ----------
  function renderTabs(s, container) {
    container.innerHTML = `
      <p class="intro-text">${escapeHtml(s.content.intro)}</p>
      <div class="tabs-container">
        <div class="tabs-list" role="tablist"></div>
        <div class="tab-panel" id="tab-panel"></div>
      </div>
      ${s.content.closing ? `<p class="intro-text" style="margin-top:14px;font-style:italic;color:var(--muted);">${escapeHtml(s.content.closing)}</p>` : ''}
    `;
    const tabsList = container.querySelector('.tabs-list');
    const panel = container.querySelector('#tab-panel');
    s.content.tabs.forEach((tab, i) => {
      const btn = document.createElement('button');
      btn.className = 'tab-btn';
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
      btn.textContent = tab.heading;
      btn.addEventListener('click', () => activateTab(i));
      tabsList.appendChild(btn);
    });
    function activateTab(i) {
      const tab = s.content.tabs[i];
      tabsList.querySelectorAll('.tab-btn').forEach((b, j) => {
        const active = j === i;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      panel.innerHTML = `<div class="tab-panel-title">${escapeHtml(tab.heading)}</div>${escapeHtml(tab.body)}`;
      panel.style.animation = 'none';
      void panel.offsetWidth;
      panel.style.animation = 'fadeIn 0.3s ease';
    }
    activateTab(0);
  }

  // ---------- Interaction: Classification Activity ----------
  function renderClassification(s, container) {
    container.innerHTML = `
      <div class="scenario-box">
        <span class="scenario-label">السيناريو</span>
        ${escapeHtml(s.content.scenario)}
      </div>
      <div class="section-h">صنّف كل إجراء</div>
      <div id="cls-list"></div>
      ${s.content.closing ? `<p class="intro-text" style="margin-top:14px;font-style:italic;color:var(--muted);">${escapeHtml(s.content.closing)}</p>` : ''}
    `;
    const list = container.querySelector('#cls-list');
    let completedCount = 0;
    s.content.items.forEach(item => {
      const div = document.createElement('div');
      div.className = 'classification-item';
      const stored = state.classificationAnswers[item.n];
      const isLocked = stored !== undefined;
      // Map JSON Arabic classifications to internal short codes
      const correctChoice = item.classification === 'حوكمة' ? 'gov' : 'comp';
      const isCorrect = stored === correctChoice;
      div.innerHTML = `
        <div class="classification-prompt"><strong>${item.n}.</strong> ${escapeHtml(item.action)}</div>
        <div class="classification-buttons">
          <button class="class-btn gov ${stored === 'gov' ? 'selected' : ''} ${isLocked ? 'locked' : ''}" data-choice="gov" type="button" ${isLocked ? 'disabled' : ''}>قرار حوكمة</button>
          <button class="class-btn comp ${stored === 'comp' ? 'selected' : ''} ${isLocked ? 'locked' : ''}" data-choice="comp" type="button" ${isLocked ? 'disabled' : ''}>إجراء امتثال</button>
        </div>
        <div class="classification-result ${isLocked ? 'show ' + (isCorrect ? 'correct' : 'incorrect') : ''}">
          ${isLocked ? (isCorrect
            ? `<strong>صحيح.</strong> ${escapeHtml(item.rationale)}`
            : `<strong>غير صحيح.</strong> التصنيف الصحيح: ${item.classification === 'حوكمة' ? 'قرار حوكمة' : 'إجراء امتثال'}. ${escapeHtml(item.rationale)}`) : ''}
        </div>
      `;
      div.querySelectorAll('.class-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const choice = btn.dataset.choice;
          state.classificationAnswers[item.n] = choice;
          saveState();
          // Re-render this slide's classification section to show feedback
          // (simplest: re-render whole screen)
          renderScreen();
          // Show toast
          if (choice === correctChoice) {
            showToast('تصنيف صحيح!', 'success');
          } else {
            showToast('تصنيف غير صحيح — راجع التبرير أدناه.', 'error');
          }
          // If all classified, mark slide completed
          if (Object.keys(state.classificationAnswers).length >= s.content.items.length) {
            state.slidesCompleted[s.slide_number - 1] = true;
            updateHeader();
          }
        });
      });
      list.appendChild(div);
    });
  }

  // ---------- Interaction: Accordion ----------
  function renderAccordion(s, container) {
    container.innerHTML = `
      <p class="intro-text">${escapeHtml(s.content.intro)}</p>
      <div class="accordion" id="acc"></div>
      ${s.content.closing ? `<p class="intro-text" style="margin-top:14px;font-style:italic;color:var(--muted);">${escapeHtml(s.content.closing)}</p>` : ''}
    `;
    const acc = container.querySelector('#acc');
    s.content.sections.forEach((sec, i) => {
      const item = document.createElement('div');
      item.className = 'acc-item';
      item.innerHTML = `
        <div class="acc-header" role="button" tabindex="0" aria-expanded="false">
          <div class="acc-icon">${i + 1}</div>
          <div class="acc-title">${escapeHtml(sec.heading)}</div>
          <span class="acc-chevron">▼</span>
        </div>
        <div class="acc-body">
          <div class="acc-body-inner">${escapeHtml(sec.body)}</div>
        </div>
      `;
      const header = item.querySelector('.acc-header');
      const toggle = () => {
        item.classList.toggle('open');
        header.setAttribute('aria-expanded', item.classList.contains('open'));
      };
      header.addEventListener('click', toggle);
      header.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
      });
      acc.appendChild(item);
    });
  }

  // ---------- Interaction: Scenario-Based Question ----------
  function renderScenario(s, container) {
    container.innerHTML = `
      <div class="scenario-box">
        <span class="scenario-label">السيناريو</span>
        ${escapeHtml(s.content.scenario)}
      </div>
      <div class="analysis-timeline">
        ${s.content.analysis_steps.map((st, i) => `
          <div class="analysis-step">
            <div class="analysis-step-num">${i + 1}</div>
            <div class="analysis-step-body">
              <strong>${escapeHtml(st.step)}</strong>
              ${escapeHtml(st.body)}
            </div>
          </div>
        `).join('')}
      </div>
      ${s.content.closing ? `<p class="intro-text" style="margin-top:14px;font-style:italic;color:var(--muted);">${escapeHtml(s.content.closing)}</p>` : ''}
    `;
  }

  // ---------- MCQ Component (reusable) ----------
  function renderMCQ(assessment, container, opts) {
    const letters = ['أ', 'ب', 'ج', 'د'];
    const stored = opts.storedAnswer;
    const isAnswered = stored !== undefined;
    const isCorrect = isAnswered && stored === assessment.correct_index;

    container.innerHTML += `
      <div class="mcq-question">${escapeHtml(assessment.question)}</div>
      <div class="mcq-options" id="mcq-opts"></div>
      <div class="feedback-box" id="mcq-feedback"></div>
    `;
    const optsWrap = container.querySelector('#mcq-opts');
    const feedback = container.querySelector('#mcq-feedback');

    assessment.options.forEach((opt, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mcq-option';
      if (isAnswered) {
        btn.classList.add('locked');
        if (i === assessment.correct_index) btn.classList.add('correct');
        if (i === stored && !isCorrect) btn.classList.add('incorrect');
      }
      btn.innerHTML = `
        <span class="mcq-letter">${letters[i]}</span>
        <span class="mcq-option-text">${escapeHtml(opt)}</span>
      `;
      btn.addEventListener('click', () => {
        if (isAnswered) return; // already answered
        const correct = i === assessment.correct_index;
        // Lock all options
        optsWrap.querySelectorAll('.mcq-option').forEach((b, j) => {
          b.classList.add('locked');
          if (j === assessment.correct_index) b.classList.add('correct');
          if (j === i && !correct) b.classList.add('incorrect');
        });
        // Feedback
        feedback.className = 'feedback-box show ' + (correct ? 'correct' : 'incorrect');
        feedback.innerHTML = correct
          ? `<span class="feedback-label">✓ إجابة صحيحة</span>${escapeHtml(assessment.feedback_correct)}`
          : `<span class="feedback-label">✗ إجابة غير صحيحة</span>${escapeHtml(assessment.feedback_incorrect)}<br><br><strong>الإجابة الصحيحة:</strong> ${escapeHtml(assessment.options[assessment.correct_index])}`;
        opts.onSelect(i, assessment.correct_index);
        showToast(correct ? 'إجابة صحيحة!' : 'إجابة غير صحيحة', correct ? 'success' : 'error');
      });
      optsWrap.appendChild(btn);
    });

    // If already answered, show feedback immediately
    if (isAnswered) {
      feedback.className = 'feedback-box show ' + (isCorrect ? 'correct' : 'incorrect');
      feedback.innerHTML = isCorrect
        ? `<span class="feedback-label">✓ إجابة صحيحة</span>${escapeHtml(assessment.feedback_correct)}`
        : `<span class="feedback-label">✗ إجابة غير صحيحة</span>${escapeHtml(assessment.feedback_incorrect)}<br><br><strong>الإجابة الصحيحة:</strong> ${escapeHtml(assessment.options[assessment.correct_index])}`;
    }
  }

  // ---------- Assessment intro ----------
  function renderAssessmentIntro() {
    const div = document.createElement('div');
    div.className = 'screen-card';
    const answered = Object.keys(state.assessmentAnswers).length;
    const total = CONTENT.final_assessment.questions.length;
    div.innerHTML = `
      <span class="eyebrow">التقييم النهائي</span>
      <h2 class="screen-title">${escapeHtml(CONTENT.final_assessment.title)}</h2>
      <p class="screen-subtitle">${escapeHtml(CONTENT.final_assessment.instructions)}</p>
      <div class="objective-box">
        <strong>إرشادات</strong>
        <ul style="padding-right:18px;margin:0;">
          <li>عدد الأسئلة: ${total}</li>
          <li>نسبة الاجتياز: ${CONTENT.final_assessment.passing_score_percent}٪</li>
          <li>كل سؤال درجته واحدة</li>
          <li>تلقّي تغذية راجعة فورية بعد كل سؤال</li>
          ${answered > 0 ? `<li style="color:var(--accent);">متابعة من السؤال ${answered + 1}</li>` : ''}
        </ul>
      </div>
      <button class="cover-start-btn" id="start-assess" type="button">${answered > 0 ? 'متابعة التقييم' : 'ابدأ التقييم'}</button>
    `;
    $main.appendChild(div);
    document.getElementById('start-assess').addEventListener('click', () => {
      // Skip to first unanswered question
      const firstUnanswered = answered; // 0-indexed
      state.currentScreen = 7 + 1 + firstUnanswered; // 7 = assessment-intro, +1 = first q
      if (state.currentScreen >= TOTAL_SCREENS - 1) state.currentScreen = TOTAL_SCREENS - 1;
      renderScreen();
      updateHeader();
      saveState();
      scrollMainTop();
    });
  }

  // ---------- Assessment Question ----------
  function renderAssessmentQuestion(q, qIndex) {
    const wrap = document.createElement('div');
    wrap.className = 'screen-card';
    const total = CONTENT.final_assessment.questions.length;
    const answered = Object.keys(state.assessmentAnswers).length;
    wrap.innerHTML = `
      <div class="assessment-progress">السؤال ${qIndex + 1} من ${total}</div>
      <div class="assessment-progress-bar"><div class="assessment-progress-fill" style="width:${((qIndex) / total) * 100}%"></div></div>
      <div class="assessment-question-num">تقييم — سؤال ${qIndex + 1}</div>
    `;
    const mcqWrap = document.createElement('div');
    mcqWrap.className = 'mcq-section';
    renderMCQ({
      question: q.q,
      options: q.options,
      correct_index: q.answer_index,
      feedback_correct: `التفسير: ${q.explanation}`,
      feedback_incorrect: `التفسير: ${q.explanation}`,
    }, mcqWrap, {
      answerKey: 'q_' + qIndex,
      onSelect: (idx, correctIdx) => {
        state.assessmentAnswers[qIndex] = idx;
        saveState();
        updateHeader();
        // Auto-advance after short delay
        setTimeout(() => {
          if (state.currentScreen < TOTAL_SCREENS - 1) {
            goNext();
          }
        }, 1600);
      },
      storedAnswer: state.assessmentAnswers[qIndex],
    });
    wrap.appendChild(mcqWrap);
    $main.appendChild(wrap);
  }

  // ---------- Results ----------
  function renderResults() {
    // Compute score
    let correct = 0;
    const total = CONTENT.final_assessment.questions.length;
    CONTENT.final_assessment.questions.forEach((q, i) => {
      if (state.assessmentAnswers[i] === q.answer_index) correct++;
    });
    state.assessmentScore = correct;
    const pct = Math.round((correct / total) * 100);
    const passing = pct >= CONTENT.final_assessment.passing_score_percent;
    const allSlidesDone = state.slidesCompleted.every(Boolean);
    const overallComplete = passing && allSlidesDone;

    // Report to SCORM
    window.ScormApi.setScore(pct, 0, 100);
    if (overallComplete) {
      window.ScormApi.setStatus('completed');
      if (passing) window.ScormApi.setStatus('passed');
    } else {
      window.ScormApi.setStatus('failed');
    }
    saveState();

    const div = document.createElement('div');
    div.className = 'screen-card results-screen';
    div.innerHTML = `
      <span class="eyebrow">النتيجة النهائية</span>
      <h2 class="screen-title" style="margin-bottom:8px;">${passing ? 'اجتزت التقييم' : 'لم تجتز التقييم بعد'}</h2>
      <div class="results-score ${passing ? 'pass' : 'fail'}">${pct}٪</div>
      <div class="results-label">${correct} / ${total} إجابة صحيحة</div>
      <div class="results-message">
        ${passing
          ? 'أداء ممتاز! لقد حققت نسبة الاجتياز المطلوبة. يمكنك مراجعة الشرائح في أي وقت لإثراء فهمك.'
          : 'لم تصل بعد إلى نسبة الاجتياز المطلوبة. ننصحك بمراجعة الشرائح وإعادة التقييم.'}
      </div>
      <div class="results-stats">
        <div class="results-stat">
          <div class="results-stat-num">${state.slidesCompleted.filter(Boolean).length}/6</div>
          <div class="results-stat-label">شرائح مكتملة</div>
        </div>
        <div class="results-stat">
          <div class="results-stat-num">${Object.keys(state.reflections).length}</div>
          <div class="results-stat-label">تأمّلات محفوظة</div>
        </div>
        <div class="results-stat">
          <div class="results-stat-num">${passing ? '✓' : '✗'}</div>
          <div class="results-stat-label">حالة الاجتياز</div>
        </div>
      </div>
      <div class="results-actions">
        <button class="results-btn" id="retry-btn" type="button">إعادة التقييم</button>
        <button class="results-btn secondary" id="review-btn" type="button">مراجعة المحتوى</button>
      </div>
    `;
    $main.appendChild(div);

    document.getElementById('retry-btn').addEventListener('click', () => {
      // Reset assessment answers
      state.assessmentAnswers = {};
      state.assessmentScore = null;
      state.currentScreen = 7; // back to assessment intro
      saveState();
      renderScreen();
      updateHeader();
      scrollMainTop();
    });
    document.getElementById('review-btn').addEventListener('click', () => {
      state.currentScreen = 0;
      saveState();
      renderScreen();
      updateHeader();
      scrollMainTop();
    });
  }

  // ---------- Fallback ----------
  function renderFallback(s, container) {
    container.innerHTML = `<p class="intro-text">${escapeHtml(JSON.stringify(s.content))}</p>`;
  }

  // ---------- Utils ----------
  function escapeHtml(str) {
    if (str === undefined || str === null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // ---------- Boot ----------
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
