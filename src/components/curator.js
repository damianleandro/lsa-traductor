/**
 * Explorador y Curador de la Base de Datos de Señas LSA.
 * Permite buscar señas léxicas, probarlas en el traductor, agregar nuevas
 * asociaciones palabra/expresión ↔ segmento de YouTube en IndexedDB,
 * y exportar/importar lexicon.json para contribuir al proyecto.
 */
import { escapeHtml } from './views.js';
import {
  parseYouTubeId,
  saveCustomSign,
  deleteCustomSign,
  exportLexiconJson,
  importLexiconJson,
} from '../data/lexiconStore.js';
import { AVATAR_PRESETS } from './avatar.js';

const CATEGORY_LABELS = {
  all: 'Todas',
  saludos: 'Saludos',
  cortesia: 'Cortesía',
  respuestas: 'Respuestas',
  pronombres: 'Pronombres',
  identidad: 'Identidad',
  sociedad: 'Sociedad',
  emergencia: 'Emergencia',
  vida: 'Vida diaria',
  tiempo: 'Tiempo',
  cotidiano: 'Cotidiano',
  verbos: 'Verbos',
  comunidad: 'Aportes',
};

export function initCurator({
  listEl,
  searchEl,
  categoryEl,
  statsEl,
  formEl,
  previewEl,
  exportBtn,
  importInput,
  getLexicon,
  onLexiconChanged,
  onTryPhrase,
  onToast,
}) {
  let query = '';
  let category = 'all';

  // Poblar selector de presets del avatar en el formulario
  const presetSel = formEl.querySelector('[name="preset"]');
  if (presetSel) {
    presetSel.innerHTML = AVATAR_PRESETS
      .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`)
      .join('');
  }

  function renderCategories() {
    const lex = getLexicon();
    const cats = ['all', ...new Set(lex.map((e) => e.category || 'comunidad'))];
    categoryEl.innerHTML = cats
      .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(CATEGORY_LABELS[c] ?? c)}</option>`)
      .join('');
    categoryEl.value = category;
  }

  function renderList() {
    const lex = getLexicon();
    const q = query.trim().toLowerCase();
    const filtered = lex.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.gloss.toLowerCase().includes(q) ||
        (item.phrases ?? []).some((p) => p.toLowerCase().includes(q)) ||
        (item.youtube?.channel ?? '').toLowerCase().includes(q)
      );
    });

    const customCount = lex.filter((e) => e.custom).length;
    statsEl.textContent = `${lex.length} señas en base (${customCount} locales) · mostrando ${filtered.length}`;

    if (!filtered.length) {
      listEl.innerHTML = '<p class="strip-empty">No se encontraron señas con ese filtro. Podés agregarla en el formulario de la derecha.</p>';
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of filtered) {
      const card = document.createElement('article');
      card.className = `lex-card${item.custom ? ' is-custom' : ''}`;
      const yt = item.youtube;
      const timeBadge = yt ? `${yt.start}s – ${yt.end}s` : 'Solo avatar 3D';
      const phrasesHtml = (item.phrases ?? []).slice(0, 4).map((p) => `<span class="lex-phrase">${escapeHtml(p)}</span>`).join('');
      card.innerHTML = `
        <div class="lex-card-head">
          <strong class="lex-gloss">${escapeHtml(item.gloss)}</strong>
          <span class="lex-cat">${escapeHtml(CATEGORY_LABELS[item.category] ?? item.category)}</span>
        </div>
        <div class="lex-phrases">${phrasesHtml}</div>
        <p class="lex-meta small muted">
          ${yt ? `YouTube · ${escapeHtml(yt.channel)} (${escapeHtml(timeBadge)})` : escapeHtml(timeBadge)}
        </p>
        ${item.notes ? `<p class="lex-notes small">${escapeHtml(item.notes)}</p>` : ''}
        <div class="lex-actions">
          <button type="button" class="chip lex-try" data-phrase="${escapeHtml(item.phrases?.[0] ?? item.gloss)}">Probar en traductor</button>
          ${item.custom ? `<button type="button" class="chip lex-del" data-id="${escapeHtml(item.id)}">Eliminar</button>` : ''}
        </div>
      `;
      frag.append(card);
    }
    listEl.replaceChildren(frag);
  }

  listEl.addEventListener('click', async (e) => {
    const tryBtn = e.target.closest('.lex-try');
    if (tryBtn) {
      onTryPhrase(tryBtn.dataset.phrase);
      return;
    }
    const delBtn = e.target.closest('.lex-del');
    if (delBtn) {
      await deleteCustomSign(delBtn.dataset.id);
      await onLexiconChanged();
      renderCategories();
      renderList();
      onToast('Seña local eliminada');
    }
  });

  searchEl.addEventListener('input', () => {
    query = searchEl.value;
    renderList();
  });

  categoryEl.addEventListener('change', () => {
    category = categoryEl.value;
    renderList();
  });

  // Vista previa embebida de YouTube al editar URL o tiempos
  const urlInput = formEl.querySelector('[name="videoUrl"]');
  const startInput = formEl.querySelector('[name="start"]');
  const endInput = formEl.querySelector('[name="end"]');
  const previewBtn = formEl.querySelector('#curator-preview-btn');

  function updatePreview() {
    const id = parseYouTubeId(urlInput.value);
    if (!id) {
      previewEl.innerHTML = '<p class="small muted">Pegá una URL o ID de YouTube y tocá «Previsualizar segmento» para verificar el recorte.</p>';
      return;
    }
    const start = Math.max(0, Math.floor(Number(startInput.value) || 0));
    const end = Math.ceil(Number(endInput.value) || start + 3);
    previewEl.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${id}?start=${start}&end=${end}&autoplay=1&rel=0" title="Vista previa de segmento LSA" allow="autoplay; encrypted-media" allowfullscreen></iframe>`;
  }

  previewBtn?.addEventListener('click', updatePreview);

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(formEl);
    try {
      const entry = await saveCustomSign({
        phrases: fd.get('phrases'),
        gloss: fd.get('gloss') || String(fd.get('phrases') ?? '').split(',')[0],
        category: fd.get('category'),
        videoId: fd.get('videoUrl'),
        start: Number(fd.get('start') || 0),
        end: Number(fd.get('end') || 0),
        channel: fd.get('channel'),
        preset: fd.get('preset'),
        face: fd.get('face'),
        notes: fd.get('notes'),
      });
      formEl.reset();
      await onLexiconChanged();
      renderCategories();
      renderList();
      onToast(`Seña «${entry.gloss}» guardada en tu base local`);
    } catch (err) {
      onToast(String(err?.message ?? err));
    }
  });

  exportBtn.addEventListener('click', async () => {
    const json = await exportLexiconJson({ onlyCustom: false });
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lsa-lexicon.json';
    a.click();
    URL.revokeObjectURL(url);
    onToast('Base de señas exportada (lsa-lexicon.json)');
  });

  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = await importLexiconJson(text);
      await onLexiconChanged();
      renderCategories();
      renderList();
      onToast(`Se importaron ${imported.length} señas`);
    } catch (err) {
      onToast(`Error al importar: ${String(err?.message ?? err)}`);
    } finally {
      importInput.value = '';
    }
  });

  renderCategories();
  renderList();

  return {
    refresh() {
      renderCategories();
      renderList();
    },
  };
}
