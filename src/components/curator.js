/**
 * Explorador y Curador de la Base de Datos de Señas LSA.
 * Permite buscar y filtrar por categoría/estado, probar señas en el traductor,
 * editar/verificar timestamps, agregar nuevas asociaciones palabra ↔ YouTube
 * en IndexedDB, exportar/importar lexicon.json y proponer aportes a GitHub.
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

const REPO_ISSUES_URL = 'https://github.com/damianleandro/lsa-traductor/issues/new';

const CATEGORY_LABELS = {
  all: 'Todas las categorías',
  saludos: 'Saludos',
  cortesia: 'Cortesía',
  respuestas: 'Respuestas',
  pronombres: 'Pronombres',
  identidad: 'Identidad',
  familia: 'Familia',
  tiempo: 'Tiempo',
  numeros: 'Números',
  verbos: 'Verbos',
  vida: 'Vida diaria',
  cotidiano: 'Cotidiano',
  salud: 'Salud',
  emergencia: 'Emergencia',
  emociones: 'Emociones',
  sociedad: 'Sociedad',
  naturaleza: 'Naturaleza',
  colores: 'Colores',
  comunidad: 'Aportes',
};

export function buildGitHubContributionUrl(entries) {
  const count = entries.length;
  const title = count === 1
    ? `[LSA Lexicon] Aporte/mejora: ${entries[0].gloss}`
    : `[LSA Lexicon] Aporte comunitario de ${count} señas`;
  const payload = JSON.stringify(entries, null, 2);
  const truncated = payload.length > 3600
    ? `${payload.slice(0, 3500)}\n... (JSON completo copiado al portapapeles)`
    : payload;
  const body = [
    '### Propuesta de actualización para `src/data/lexicon.json`',
    '',
    `- Cantidad de señas: **${count}**`,
    '- Generado desde el Curador web de **Dactilo · LSA Traductor**.',
    '',
    '```json',
    truncated,
    '```',
  ].join('\n');
  const params = new URLSearchParams({ title, body });
  return `${REPO_ISSUES_URL}?${params.toString()}`;
}

export function initCurator({
  listEl,
  searchEl,
  categoryEl,
  statusEl,
  statsEl,
  formEl,
  previewEl,
  exportBtn,
  proposeBtn,
  importInput,
  getLexicon,
  onLexiconChanged,
  onTryPhrase,
  onToast,
}) {
  let query = '';
  let category = 'all';
  let statusFilter = 'all';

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
      if (statusFilter === 'verified' && !item.verified) return false;
      if (statusFilter === 'draft' && item.verified) return false;
      if (statusFilter === 'custom' && !item.custom) return false;
      if (!q) return true;
      return (
        item.gloss.toLowerCase().includes(q) ||
        (item.phrases ?? []).some((p) => p.toLowerCase().includes(q)) ||
        (item.youtube?.channel ?? '').toLowerCase().includes(q)
      );
    });

    const verifiedCount = lex.filter((e) => e.verified).length;
    const customCount = lex.filter((e) => e.custom).length;
    const phraseCount = lex.reduce((acc, e) => acc + (e.phrases?.length ?? 0), 0);
    statsEl.textContent = `${lex.length} señas (${phraseCount} expresiones · ${verifiedCount} verificadas · ${customCount} locales) · mostrando ${filtered.length}`;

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
      const statusBadge = item.verified
        ? '<span class="lex-status is-verified" title="Timestamp verificado">✓ Verificada</span>'
        : '<span class="lex-status is-draft" title="Borrador abierto a verificación comunitaria">Por verificar</span>';
      card.innerHTML = `
        <div class="lex-card-head">
          <strong class="lex-gloss">${escapeHtml(item.gloss)}</strong>
          <span class="lex-cat">${escapeHtml(CATEGORY_LABELS[item.category] ?? item.category)}</span>
        </div>
        <div class="lex-phrases">${phrasesHtml}</div>
        <p class="lex-meta small muted">
          ${statusBadge} · ${yt ? `${escapeHtml(yt.channel)} (${escapeHtml(timeBadge)})` : escapeHtml(timeBadge)}
        </p>
        ${item.notes ? `<p class="lex-notes small">${escapeHtml(item.notes)}</p>` : ''}
        <div class="lex-actions">
          <button type="button" class="chip lex-try" data-phrase="${escapeHtml(item.phrases?.[0] ?? item.gloss)}">Probar</button>
          <button type="button" class="chip lex-edit" data-id="${escapeHtml(item.id)}">Editar / Verificar</button>
          ${item.custom ? `<button type="button" class="chip lex-del" data-id="${escapeHtml(item.id)}">Eliminar</button>` : ''}
        </div>
      `;
      frag.append(card);
    }
    listEl.replaceChildren(frag);
  }

  function loadIntoEditor(item) {
    if (!item) return;
    formEl.querySelector('[name="id"]').value = item.id ?? '';
    formEl.querySelector('[name="phrases"]').value = (item.phrases ?? []).join(', ');
    formEl.querySelector('[name="gloss"]').value = item.gloss ?? '';
    const catSel = formEl.querySelector('[name="category"]');
    if (catSel && [...catSel.options].some((o) => o.value === item.category)) catSel.value = item.category;
    formEl.querySelector('[name="videoUrl"]').value = item.youtube?.videoId ? `https://www.youtube.com/watch?v=${item.youtube.videoId}` : '';
    formEl.querySelector('[name="start"]').value = item.youtube?.start ?? 0;
    formEl.querySelector('[name="end"]').value = item.youtube?.end ?? 2.5;
    formEl.querySelector('[name="channel"]').value = item.youtube?.channel ?? '';
    if (presetSel && item.avatar?.preset && [...presetSel.options].some((o) => o.value === item.avatar.preset)) {
      presetSel.value = item.avatar.preset;
    }
    formEl.querySelector('[name="notes"]').value = item.notes ?? '';
    const verChk = formEl.querySelector('[name="verified"]');
    if (verChk) verChk.checked = true;
    updatePreview();
    formEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    onToast(`Editando «${item.gloss}» — ajustá el recorte y guardá`);
  }

  listEl.addEventListener('click', async (e) => {
    const tryBtn = e.target.closest('.lex-try');
    if (tryBtn) {
      onTryPhrase(tryBtn.dataset.phrase);
      return;
    }
    const editBtn = e.target.closest('.lex-edit');
    if (editBtn) {
      const found = getLexicon().find((x) => x.id === editBtn.dataset.id);
      loadIntoEditor(found);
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

  statusEl?.addEventListener('change', () => {
    statusFilter = statusEl.value;
    renderList();
  });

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
        id: fd.get('id') || undefined,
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
        verified: fd.get('verified') === 'on',
      });
      formEl.reset();
      formEl.querySelector('[name="id"]').value = '';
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

  proposeBtn?.addEventListener('click', async () => {
    const custom = getLexicon().filter((e) => e.custom);
    if (!custom.length) {
      onToast('Primero agregá o editá al menos una seña para proponerla en GitHub');
      return;
    }
    const json = JSON.stringify(custom, null, 2);
    try { await navigator.clipboard.writeText(json); } catch {}
    const url = buildGitHubContributionUrl(custom);
    window.open(url, '_blank', 'noopener');
    onToast(`Se copió el JSON de ${custom.length} ${custom.length === 1 ? 'seña' : 'señas'} y se abrió GitHub`);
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
