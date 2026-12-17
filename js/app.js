/* ==========================================================================
   DRC Ph.D. Assessment Form Generator
   - Binds form inputs to the A4 document replica (live preview)
   - Autosaves entries in localStorage
   - Exports the two pages to a PDF (html2canvas + jsPDF)
   ========================================================================== */
(function () {
  'use strict';

  const STORAGE_KEY = 'drc-phd-assessment-form-v1';
  const EMAIL_DOMAIN = '@nitgoa.ac.in';
  const PAGE_W = 794; // A4 width in CSS px at 96 dpi
  const PDF_SCALE = 3; // render resolution multiplier (≈288 dpi)

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const form = $('#drcForm');
  const pagesEl = $('#pages');
  const previewScroll = $('#previewScroll');
  const previewPanel = $('#previewPanel');
  const sigFile = $('#signatureFile');
  const sigThumb = $('#sigThumb');
  const btnClearSig = $('#btnClearSig');

  let signatureDataUrl = '';

  /* ---------------------------------------------------------------- utils */

  /** yyyy-mm-dd -> dd/mm/yyyy (empty stays empty) */
  function formatDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return y && m && d ? `${d}/${m}/${y}` : iso;
  }

  function todayIso() {
    const t = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  }

  function toast(message, isError = false) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.toggle('error', isError);
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 3200);
  }

  /** Collects every named control of the form into a plain object. */
  function readForm() {
    const data = {};
    $$('input[name], select[name], textarea[name]', form).forEach((el) => {
      if (el.type === 'radio') {
        if (el.checked) data[el.name] = el.value;
      } else if (el.type === 'checkbox') {
        data[el.name] = el.checked;
      } else if (el.type !== 'file') {
        data[el.name] = el.value.trim();
      }
    });
    return data;
  }

  function writeForm(data) {
    Object.entries(data).forEach(([name, value]) => {
      const fields = $$(`[name="${CSS.escape(name)}"]`, form);
      fields.forEach((el) => {
        if (el.type === 'radio') el.checked = el.value === value;
        else if (el.type === 'checkbox') el.checked = !!value;
        else if (el.type !== 'file') el.value = value;
      });
    });
  }

  /* ---------------------------------------------------- preview rendering */

  /** Turns raw form values into the text printed on the document. */
  function toDocumentValues(d) {
    let email = d.emailUser || '';
    if (email && !email.includes('@')) email += EMAIL_DOMAIN;
    if (!email) email = '\u00A0'.repeat(18) + EMAIL_DOMAIN; // keeps the template look

    // Optional co-guide: appended to "Name of Research Guide(s)"
    const coGuide = d.hasCoGuide ? d.coGuideName : '';
    const guideName = [d.guideName, coGuide].filter(Boolean).join(', ');

    return {
      ...d,
      guideName,
      coGuideName: coGuide,
      drcCoSupervisor: d.hasCoGuide ? d.drcCoSupervisor : '',
      dateOfJoining: formatDate(d.dateOfJoining),
      compExamDate: formatDate(d.compExamDate),
      drcMeetingDate: formatDate(d.drcMeetingDate),
      signatureDate: formatDate(d.signatureDate),
      email,
    };
  }

  function render() {
    const raw = readForm();
    const v = toDocumentValues(raw);

    $$('[data-bind]').forEach((el) => {
      const key = el.dataset.bind;
      el.textContent = v[key] != null ? v[key] : '';
    });

    // Co-guide: show the input only when ticked; add a DRC row only when named
    $('#coGuideField').hidden = !raw.hasCoGuide;
    $('#drcCoField').hidden = !raw.hasCoGuide;
    $$('[data-cog]').forEach((el) => { el.hidden = !v.drcCoSupervisor; });

    // Decision: strike through the option that was not chosen
    $$('.opt[data-opt]').forEach((el) => {
      el.classList.toggle('struck', !!raw.decision && el.dataset.opt !== raw.decision);
    });

    // Signature image (all copies)
    $$('img[data-sig]').forEach((img) => {
      if (signatureDataUrl) {
        img.src = signatureDataUrl;
        img.classList.add('has');
      } else {
        img.removeAttribute('src');
        img.classList.remove('has');
      }
    });

    save(raw);
  }

  /* ------------------------------------------------------------- storage */

  function save(raw) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ fields: raw, signature: signatureDataUrl }));
    } catch (err) {
      // Quota exceeded (very large signature image): keep the fields at least
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ fields: raw, signature: '' }));
      } catch (_) { /* storage unavailable — nothing to do */ }
    }
  }

  function restore() {
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (_) { stored = null; }

    if (stored && stored.fields) {
      writeForm(stored.fields);
      setSignature(stored.signature || '', false);
    } else {
      form.elements.signatureDate.value = todayIso();
    }
  }

  /* ----------------------------------------------------------- signature */

  function setSignature(dataUrl, rerender = true) {
    signatureDataUrl = dataUrl || '';
    sigThumb.innerHTML = '';
    if (signatureDataUrl) {
      const img = new Image();
      img.src = signatureDataUrl;
      img.alt = 'Signature';
      sigThumb.appendChild(img);
    } else {
      sigThumb.innerHTML = '<span>No signature</span>';
    }
    btnClearSig.hidden = !signatureDataUrl;
    if (rerender) render();
  }

  /** Reads the uploaded image and downsizes it to keep storage/PDF small. */
  function handleSignatureFile(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast('Please choose an image file (PNG or JPG).', true);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 600, maxH = 200;
        const ratio = Math.min(1, maxW / img.width, maxH / img.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * ratio);
        canvas.height = Math.round(img.height * ratio);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        setSignature(canvas.toDataURL('image/png'));
      };
      img.onerror = () => toast('That image could not be read.', true);
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  /* ------------------------------------------------------- preview scale */

  // zoom === null means "fit to width"; otherwise an absolute scale (1 = 100%)
  let zoom = null;
  const ZOOM_STEPS = [0.3, 0.4, 0.5, 0.6, 0.75, 0.9, 1, 1.25, 1.5, 2];

  function fitScale() {
    const cs = getComputedStyle(previewScroll);
    const available = previewScroll.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return Math.max(0.2, Math.min(1, available / PAGE_W));
  }

  function fitPreview() {
    if (!previewScroll.clientWidth) return; // preview hidden (phone/tablet, closed)
    const scale = zoom == null ? fitScale() : zoom;
    pagesEl.style.setProperty('--s', scale.toFixed(4));
    $('#zoomFit').textContent = Math.round(scale * 100) + '%';
    $('#zoomFit').title = zoom == null ? 'Fitted to width' : 'Fit to width';
  }

  function stepZoom(dir) {
    const current = zoom == null ? fitScale() : zoom;
    const next = dir > 0
      ? ZOOM_STEPS.find((s) => s > current + 0.001)
      : [...ZOOM_STEPS].reverse().find((s) => s < current - 0.001);
    if (next != null) { zoom = next; fitPreview(); }
  }

  /* ------------------------------------------------------------ validate */

  function validate() {
    const required = $$('[required]', form);
    const missing = required.filter((el) => !el.value.trim());
    required.forEach((el) => el.classList.toggle('invalid', !el.value.trim()));

    const phone = form.elements.phone;
    const phoneBad = phone.value.trim() && !/^[+\d][\d\s-]{6,}$/.test(phone.value.trim());
    phone.classList.toggle('invalid', !!phoneBad);

    return { missing, phoneBad };
  }

  /* ---------------------------------------------------------- PDF export */

  async function downloadPdf() {
    const { missing, phoneBad } = validate();
    if (missing.length) {
      const names = missing.map((el) => el.closest('.field').querySelector('span').textContent.replace('*', '').trim());
      const go = window.confirm(`${names.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} empty.\n\nDownload the PDF anyway?`);
      if (!go) { missing[0].focus(); return; }
    }
    if (phoneBad) {
      toast('Phone number looks invalid. Please check it.', true);
      form.elements.phone.focus();
      return;
    }

    if (typeof window.html2canvas !== 'function' || !window.jspdf) {
      toast('PDF library failed to load. Check the js/vendor folder.', true);
      return;
    }

    const overlay = $('#overlay');
    const btn = $('#btnDownload');
    overlay.hidden = false;
    btn.disabled = true;

    const stage = $('#renderStage');
    stage.innerHTML = '';

    try {
      render();
      if (document.fonts && document.fonts.ready) await document.fonts.ready;

      // Unscaled copies of the pages so the capture is pixel-accurate
      const clones = $$('.page', pagesEl).map((page) => {
        const c = page.cloneNode(true);
        c.removeAttribute('id');
        stage.appendChild(c);
        return c;
      });
      await waitForImages(stage);

      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });

      for (let i = 0; i < clones.length; i++) {
        const canvas = await window.html2canvas(clones[i], {
          scale: PDF_SCALE,
          backgroundColor: '#ffffff',
          logging: false,
          useCORS: true,
          windowWidth: Math.max(document.documentElement.clientWidth, PAGE_W),
        });
        if (i > 0) pdf.addPage('a4', 'portrait');
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
      }

      const d = readForm();
      pdf.setProperties({
        title: 'Ph.D. Research Progress Assessment Report',
        subject: 'DRC assessment forms 5 and 6',
        author: d.scholarName || '',
      });
      pdf.save(buildFileName(d));
      toast('PDF downloaded.');
    } catch (err) {
      console.error(err);
      toast('Could not generate the PDF: ' + (err && err.message ? err.message : err), true);
    } finally {
      stage.innerHTML = '';
      overlay.hidden = true;
      btn.disabled = false;
    }
  }

  function buildFileName(d) {
    const clean = (s) => (s || '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_');
    const parts = ['PhD_Assessment', clean(d.rollNo), clean(d.scholarName)].filter(Boolean);
    return parts.join('_') + '.pdf';
  }

  function waitForImages(root) {
    const imgs = $$('img', root).filter((img) => img.getAttribute('src'));
    return Promise.all(imgs.map((img) => (img.complete ? Promise.resolve() : new Promise((res) => {
      img.onload = img.onerror = res;
    }))));
  }

  /* --------------------------------------------------------------- reset */

  function resetForm() {
    if (!window.confirm('Clear all entries and start over?')) return;
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) { /* ignore */ }
    form.reset();
    sigFile.value = '';
    form.elements.signatureDate.value = todayIso();
    $$('.invalid', form).forEach((el) => el.classList.remove('invalid'));
    setSignature('');
    toast('Form cleared.');
  }

  /* ---------------------------------------------------------------- init */

  function init() {
    // Letterhead (embedded data URL so the canvas is never "tainted" on file://)
    $$('.letterhead-img').forEach((img) => { img.src = window.HEADER_IMAGE || 'assets/nitgoa-header.png'; });

    restore();
    render();
    fitPreview();

    // Keep the DRC "(5) Co-Supervisor" name in step with the co-guide name,
    // unless the user has typed something different into it.
    let lastCoGuide = form.elements.coGuideName.value.trim();
    const syncCoSupervisor = () => {
      const co = form.elements.coGuideName.value.trim();
      const drcCo = form.elements.drcCoSupervisor;
      if (!drcCo.value.trim() || drcCo.value.trim() === lastCoGuide) drcCo.value = co;
      lastCoGuide = co;
    };
    syncCoSupervisor();
    render();

    form.addEventListener('input', (e) => {
      if (e.target.name === 'coGuideName') syncCoSupervisor();
      if (e.target.classList.contains('invalid') && e.target.value.trim()) e.target.classList.remove('invalid');
      render();
    });
    form.addEventListener('change', render);
    form.addEventListener('submit', (e) => e.preventDefault());

    sigFile.addEventListener('change', () => handleSignatureFile(sigFile.files[0]));
    btnClearSig.addEventListener('click', () => { sigFile.value = ''; setSignature(''); });

    $('#btnDownload').addEventListener('click', downloadPdf);
    $('#btnReset').addEventListener('click', resetForm);

    const togglePreview = (open) => {
      previewPanel.classList.toggle('open', open);
      $('#btnPreviewToggle').textContent = open ? 'Hide preview' : 'Show preview';
      if (open) fitPreview();
    };
    $('#btnPreviewToggle').addEventListener('click', () => togglePreview(!previewPanel.classList.contains('open')));
    $('#btnPreviewClose').addEventListener('click', () => togglePreview(false));

    $('#zoomIn').addEventListener('click', () => stepZoom(1));
    $('#zoomOut').addEventListener('click', () => stepZoom(-1));
    $('#zoomFit').addEventListener('click', () => { zoom = null; fitPreview(); });

    if ('ResizeObserver' in window) new ResizeObserver(fitPreview).observe(previewScroll);
    else window.addEventListener('resize', fitPreview);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
