// ============================================================================
// Asistente de Audiencias - Frontend (React + Socket.IO + Tailwind CSS)
// App.jsx
// ============================================================================
import { useState, useRef, useEffect, useCallback } from 'react';
import { io } from 'socket.io-client';
import Swal from 'sweetalert2';

// =================== Configuracion ===================
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3000';
const MAX_SESSION_MINUTES = Number(import.meta.env.VITE_MAX_SESSION_MINUTES) || 30;
const MAX_SESSION_MS = MAX_SESSION_MINUTES * 60 * 1000;
const PAGE_SIZE = 5;
const TOKEN_KEY = 'asistente_token';
const DEFAULT_SUBSCRIPTION_DAYS = 30;
const TYPING_SPEED_MS = 28;
const MAX_FILE_MB = 10;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
const FILE_EXTENSIONS = ['.pdf', '.docx', '.txt'];
const STOP_WAIT_MS = 15000;

// -- Rutas: '/' landing publica (landing.html), '/login' acceso, '/app' aplicacion protegida --
// landing.html debe estar en la carpeta public/ del proyecto (Vite la sirve en la raiz).
const LANDING_SRC = '/landing.html';
const ROUTES = ['/', '/login', '/app'];
// Enlaces/botones de landing.html que deben abrir una ruta de la app (ademas de href="/login" o href="/app").
// Tambien funciona poniendo data-route="/login" en cualquier elemento del HTML.
const LANDING_ROUTE_ALIASES = { '#login': '/login', 'login': '/login', 'login.html': '/login' };
const getRoute = () => {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  return ROUTES.includes(path) ? path : '/';
};

const BLUE = '#0A57A7';
const INITIAL_FORM = { case_name: '', case_description: '', tipo: '', audioSource: 'mic', file: null };

// -- Tipos de audiencia: el valor se guarda en la BD y define el prompt del asistente --
const AUDIENCE_TYPES = [
  { value: 'penal', label: 'Penal', hint: 'Delitos, fiscalia y defensa' },
  { value: 'civil', label: 'Civil', hint: 'Contratos, deudas y responsabilidad' },
  { value: 'laboral', label: 'Laboral', hint: 'Relaciones y conflictos de trabajo' },
  { value: 'administrativo', label: 'Administrativo', hint: 'Actos y entidades del Estado' }
];
const AUDIENCE_TYPE_LABEL = Object.fromEntries(AUDIENCE_TYPES.map((t) => [t.value, t.label]));

// -- Fases: son las mismas para todos los tipos de audiencia y siempre se llaman asi --
// (el servidor valida el orden: el contrainterrogatorio exige el interrogatorio finalizado,
// y los dos indirectos exigen ambos)
const PHASES = [
  { key: 'interrogatorio', name: 'Interrogatorio' },
  { key: 'contrainterrogatorio', name: 'Contrainterrogatorio' },
  { key: 'indirecto', name: 'Interrogatorio indirecto' },
  { key: 'contra_indirecto', name: 'Contrainterrogatorio indirecto' }
];
const PHASE_LABEL = Object.fromEntries(PHASES.map((p) => [p.key, p.name]));

// -- Estados de una sesion de fase --
const RUN_STATUS = {
  pending: { label: 'Pendiente', dot: 'bg-gray-400', chip: 'bg-gray-100 text-gray-600' },
  active: { label: 'En curso', dot: 'bg-emerald-500', chip: 'bg-emerald-100 text-emerald-800' },
  completed: { label: 'Finalizada', dot: 'bg-blue-500', chip: 'bg-blue-50 text-legalBlue' }
};

// -- Cada tipo de sugerencia del asistente tiene su propio color y etiqueta --
const FEED_KINDS = {
  objection: { label: 'Objecion', card: 'border-l-rose-500 bg-rose-50/50', chip: 'bg-rose-100 text-rose-800', ring: 'ring-rose-300' },
  question: { label: 'Pregunta', card: 'border-l-emerald-500 bg-white', chip: 'bg-emerald-100 text-emerald-800', ring: 'ring-emerald-300' },
  contradiction: { label: 'Contradiccion', card: 'border-l-amber-500 bg-white', chip: 'bg-amber-100 text-amber-800', ring: 'ring-amber-300' },
  key_data: { label: 'Dato clave', card: 'border-l-sky-500 bg-white', chip: 'bg-sky-100 text-sky-800', ring: 'ring-sky-300' }
};
const FEED_FILTERS = [
  { id: 'all', label: 'Todo', match: () => true },
  { id: 'objection', label: 'Objeciones', match: (i) => i.kind === 'objection' },
  { id: 'question', label: 'Preguntas', match: (i) => i.kind === 'question' },
  { id: 'alert', label: 'Alertas', match: (i) => i.kind === 'contradiction' || i.kind === 'key_data' }
];
const QUESTION_CATEGORY_LABEL = {
  aclarar: 'Aclarar', precisar: 'Precisar', verificar: 'Verificar',
  cuestionar: 'Cuestionar', profundizar: 'Profundizar'
};
const INITIAL_AI_STATUS = { state: 'idle', message: 'Esperando el inicio de la audiencia' };

// -- Casos de ejemplo que se simulan en la portada --
const DEMO_SCENARIOS = [
  {
    id: 'hurto', label: 'Hurto',
    transcript: 'Yo vi cuando el senor salio corriendo de la tienda con una caja en la mano. Eso fue como a las nueve de la noche.',
    question: 'Que caracteristicas fisicas o de vestimenta pudo observar en la persona que salio corriendo?'
  },
  {
    id: 'contrato', label: 'Contrato',
    transcript: 'Firmamos el contrato en marzo, pero la entrega del inmueble nunca se hizo. Yo ya habia pagado la mitad del precio acordado.',
    question: 'Que documento o comprobante acredita el pago de la mitad del precio y en que fecha se hizo?'
  },
  {
    id: 'accidente', label: 'Accidente',
    transcript: 'El semaforo estaba en verde para mi. La moto aparecio de la nada por el carril izquierdo y no alcance a frenar.',
    question: 'A que velocidad aproximada iba su vehiculo al momento del impacto y como la estimo?'
  }
];

// =================== Clases reutilizables (Tailwind) ===================
const CARD = 'bg-white border border-gray-200 rounded-lg';
const INPUT =
  'w-full bg-white border border-gray-300 rounded-lg px-4 py-3 text-base placeholder:text-gray-400 ' +
  'focus:outline-none focus:border-legalBlue focus:ring-2 focus:ring-blue-100';
const BTN =
  'inline-flex items-center justify-center rounded-lg px-5 py-3 text-base font-medium transition-colors ' +
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-40 disabled:cursor-not-allowed';
const BTN_PRIMARY = `${BTN} bg-legalBlue text-white hover:bg-blue-800 focus-visible:ring-legalBlue`;
const BTN_GREEN = `${BTN} bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:ring-emerald-600`;
const BTN_OUTLINE = `${BTN} border border-gray-300 text-gray-700 bg-white hover:bg-gray-100 focus-visible:ring-gray-400`;
const BTN_DANGER = `${BTN} bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-600`;
const BTN_SMALL =
  'inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 ' +
  'transition-colors hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-legalBlue';
// eslint-disable-next-line no-unused-vars
const NAV_LINK =
  'rounded-lg px-3 py-2 text-base text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 ' +
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-legalBlue';

// Color del indicador segun el estado del asistente.
const STATUS_DOT = {
  idle: 'bg-gray-300',
  listening: 'bg-emerald-500',
  no_context: 'bg-amber-400',
  thinking: 'bg-legalBlue animate-pulse',
  error: 'bg-red-500'
};

// =================== Utilidades ===================
const formatDateTime = (value) => new Date(value).toLocaleString('es-CO');
const formatTime = (value) => new Date(value).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
const formatDateOnly = (value) => {
  if (!value) return 'Sin fecha';
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });
};
const formatFileSize = (bytes = 0) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const getDateInputValue = (daysFromToday = 0) => {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};
/** Une preguntas y alertas guardadas en una sola linea de tiempo (de la mas antigua a la mas reciente). */
const buildFeedFromDetails = (questions = [], alerts = []) =>
  [
    ...questions.map((q) => ({ ...q, kind: 'question', key: `q-${q.id}`, variants: q.variants || [] })),
    ...alerts.map((a) => ({ ...a, key: `a-${a.id}` }))
  ].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

const readToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };
const saveToken = (token) => {
  try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); }
  catch { /* almacenamiento bloqueado; la sesion sigue en memoria */ }
};
const showToast = (title, icon = 'success') =>
  Swal.fire({ toast: true, title, icon, position: 'top-end', timer: 3000, showConfirmButton: false });

// =================== Hooks ===================
function usePrefersReducedMotion() {
  const [reduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  return reduced;
}
function useTypewriter(text, instant) {
  const [state, setState] = useState({ text, length: 0 });
  const length = instant ? text.length : state.text === text ? state.length : 0;
  useEffect(() => {
    if (instant || length >= text.length) return undefined;
    const timer = setTimeout(() => setState({ text, length: length + 1 }), TYPING_SPEED_MS);
    return () => clearTimeout(timer);
  }, [text, length, instant]);
  return { shown: text.slice(0, length), done: length >= text.length };
}
function useFresh(createdAt, active, duration = 7000) {
  const remaining = () => duration - (Date.now() - new Date(createdAt).getTime());
  const [fresh, setFresh] = useState(() => active && remaining() > 0);
  useEffect(() => {
    if (!active) return undefined;
    const left = remaining();
    if (left <= 0) { setFresh(false); return undefined; }
    const timer = setTimeout(() => setFresh(false), left);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createdAt, active, duration]);
  return active && fresh;
}

// =================== Componentes de presentacion ===================
function TipoBadge({ tipo }) {
  if (!tipo) return null;
  return (
    <span className="inline-flex items-center rounded-md border border-blue-100 bg-blue-50 px-2 py-0.5 text-sm text-legalBlue">
      {AUDIENCE_TYPE_LABEL[tipo] || tipo}
    </span>
  );
}
function RunBadge({ status }) {
  const meta = RUN_STATUS[status] || RUN_STATUS.pending;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium ${meta.chip}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
}
function EmptyState({ title, text }) {
  return (
    <div className="h-full min-h-40 flex flex-col items-center justify-center text-center px-6 py-10">
      <p className="text-lg text-gray-600">{title}</p>
      {text && <p className="text-base text-gray-400 mt-1 max-w-sm">{text}</p>}
    </div>
  );
}

// =================== Asistente: tarjetas y linea de tiempo ===================
function FeedCard({ item, live, extraLabel, onDismiss, children }) {
  const style = FEED_KINDS[item.kind] || FEED_KINDS.question;
  const fresh = useFresh(item.created_at, live);
  return (
    <article className={`border border-gray-200 border-l-4 rounded-lg p-4 transition-shadow ${style.card} ${fresh ? `ring-2 ${style.ring}` : ''}`}>
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className={`rounded-md px-2 py-0.5 text-xs font-semibold uppercase tracking-wide ${style.chip}`}>
            {style.label}
          </span>
          {extraLabel && <span className="text-sm text-gray-500">{extraLabel}</span>}
          {item.stage_name && <span className="text-xs text-legalBlue">{item.stage_name}</span>}
          {fresh && <span className="text-xs font-medium text-gray-500 motion-safe:animate-pulse">Nuevo</span>}
        </div>
        <span className="text-sm text-gray-400 shrink-0">{formatTime(item.created_at)}</span>
      </div>
      {children}
      {onDismiss && (
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={() => onDismiss(item.key)}
            className="rounded-lg px-2 py-1 text-sm text-gray-400 hover:text-gray-700 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-legalBlue">
            Descartar
          </button>
        </div>
      )}
    </article>
  );
}
function ObjectionCard(props) {
  const { item } = props;
  return (
    <FeedCard {...props} extraLabel={item.subtype}>
      <p className="text-lg font-semibold text-gray-900">{item.title}</p>
      {item.quote && <p className="mt-2 text-base italic leading-relaxed text-gray-700">"{item.quote}"</p>}
      {item.detail && <p className="mt-2 text-base text-gray-600">{item.detail}</p>}
      {item.say && (
        <div className="mt-3 rounded-lg border border-rose-200 bg-white px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-rose-700">Puedes decir</p>
          <p className="mt-1 text-lg font-medium leading-snug text-gray-900">{item.say}</p>
        </div>
      )}
      {item.note && <p className="mt-3 text-sm text-gray-500">{item.note}</p>}
    </FeedCard>
  );
}
function QuestionItem(props) {
  const { item } = props;
  const variants = item.variants || [];
  return (
    <FeedCard {...props} extraLabel={QUESTION_CATEGORY_LABEL[item.category]}>
      <div className="rounded-lg border border-emerald-100 bg-emerald-50 px-4 py-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Mejor version</p>
        <p className="mt-1 text-xl leading-snug text-gray-900">{item.question}</p>
      </div>
      {variants.length > 0 && (
        <ul className="mt-3 space-y-2">
          {variants.map((variant) => (
            <li key={variant.label} className="flex gap-3">
              <span className="w-24 shrink-0 pt-0.5 text-sm text-gray-400">{variant.label}</span>
              <span className="text-base leading-snug text-gray-700">{variant.text}</span>
            </li>
          ))}
        </ul>
      )}
      {item.reason && <p className="mt-3 text-sm text-gray-500">{item.reason}</p>}
    </FeedCard>
  );
}
function ContradictionCard(props) {
  const { item } = props;
  return (
    <FeedCard {...props}>
      <p className="text-lg font-semibold text-gray-900">{item.title}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Antes{item.stage_name ? ` (${item.stage_name})` : ''}</p>
          <p className="mt-1 text-base text-gray-700">"{item.quote_prev}"</p>
        </div>
        <div className="rounded-lg border border-amber-100 bg-amber-50 px-3 py-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">Ahora</p>
          <p className="mt-1 text-base text-gray-700">"{item.quote}"</p>
        </div>
      </div>
      {item.detail && <p className="mt-3 text-base text-gray-600">{item.detail}</p>}
    </FeedCard>
  );
}
function KeyDataCard(props) {
  const { item } = props;
  return (
    <FeedCard {...props}>
      <p className="text-sm font-semibold text-sky-800">{item.title}</p>
      <p className="mt-1 text-lg leading-snug text-gray-900">{item.detail}</p>
    </FeedCard>
  );
}
const FEED_CARD_BY_KIND = {
  objection: ObjectionCard, question: QuestionItem,
  contradiction: ContradictionCard, key_data: KeyDataCard
};

/**
 * Linea de tiempo del asistente con filtros. En vivo muestra ademas el aviso
 * de "sin contexto suficiente".
 */
function AssistantFeed({ items, status, live, listClassName }) {
  const [filter, setFilter] = useState('all');
  const [dismissed, setDismissed] = useState(() => new Set());
  const visibleItems = items.filter((item) => !dismissed.has(item.key));
  const activeFilter = FEED_FILTERS.find((o) => o.id === filter) || FEED_FILTERS[0];
  const shownItems = visibleItems.filter(activeFilter.match);
  const dismiss = (key) => setDismissed((prev) => new Set(prev).add(key));
  return (
    <>
      <div className="flex flex-wrap gap-2 px-5 py-3 border-b border-gray-200">
        {FEED_FILTERS.map((option) => {
          const count = visibleItems.filter(option.match).length;
          return (
            <button key={option.id} type="button" onClick={() => setFilter(option.id)}
              aria-pressed={filter === option.id}
              className={`rounded-lg px-3 py-1.5 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-legalBlue ${filter === option.id ? 'bg-gray-800 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
              {option.label} <span className="opacity-70">{count}</span>
            </button>
          );
        })}
      </div>
      <div className={listClassName}>
        {live && status?.state === 'no_context' && (
          <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50/60 px-4 py-3">
            <p className="text-base font-medium text-amber-900">Aun no hay contexto suficiente</p>
            <p className="mt-0.5 text-sm text-amber-800/80">
              Sigo escuchando. Cuando la audiencia aporte mas informacion, sugerire la siguiente pregunta.
            </p>
          </div>
        )}
        {visibleItems.length === 0 ? (
          <EmptyState
            title={live ? 'Aun no hay sugerencias' : 'Sin sugerencias'}
            text={live
              ? 'Las objeciones, preguntas y alertas apareceran aqui a medida que avance la audiencia.'
              : 'El asistente no genero nada en esta audiencia.'}
          />
        ) : shownItems.length === 0 ? (
          <EmptyState title="Nada en esta categoria" text="Prueba con otro filtro." />
        ) : (
          shownItems.map((item) => {
            const Card = FEED_CARD_BY_KIND[item.kind] || QuestionItem;
            return <Card key={item.key} item={item} live={live} onDismiss={live ? dismiss : undefined} />;
          })
        )}
      </div>
    </>
  );
}

/** Paginacion reutilizable. */
function Pagination({ page, totalPages, onChange }) {
  return (
    <div className="mt-8 pt-5 border-t border-gray-200 flex flex-col sm:flex-row items-center justify-between gap-4">
      <p className="text-base text-gray-500">Pagina {page} de {totalPages}</p>
      <div className="flex w-full sm:w-auto gap-2">
        <button disabled={page <= 1} onClick={() => onChange(page - 1)} className={`${BTN_OUTLINE} flex-1 sm:flex-none`}>
          Anterior
        </button>
        <button disabled={page >= totalPages} onClick={() => onChange(page + 1)} className={`${BTN_PRIMARY} flex-1 sm:flex-none`}>
          Siguiente
        </button>
      </div>
    </div>
  );
}

/** Campo de busqueda reutilizable. */
function SearchInput({ value, onChange, placeholder, label }) {
  return (
    <div className="relative">
      <input type="text" value={value} onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder} aria-label={label} className={`${INPUT} pl-12 pr-12`} />
      <svg className="w-5 h-5 text-gray-400 absolute left-4 top-1/2 -translate-y-1/2" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="m19.6 21l-6.3-6.3q-.75.6-1.725.95T9.5 16q-2.725 0-4.612-1.888T3 9.5t1.888-4.612T9.5 3t4.613 1.888T16 9.5q0 1.1-.35 2.075T14.7 13.3l6.3 6.3zM9.5 14q1.875 0 3.188-1.312T14 9.5t-1.312-3.187T9.5 5T6.313 6.313T5 9.5t1.313 3.188T9.5 14" />
      </svg>
      {value && (
        <button type="button" onClick={() => onChange('')} aria-label="Limpiar busqueda"
          className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100">
          ✕
        </button>
      )}
    </div>
  );
}

/** Ventana modal accesible: se cierra con Escape o al hacer clic fuera. */
function Modal({ title, onClose, children }) {
  useEffect(() => {
    const handleKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/40 sm:p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto bg-white rounded-t-lg sm:rounded-lg p-6 sm:p-8">
        <h2 className="text-xl sm:text-2xl font-semibold text-gray-800 mb-6">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** Archivo opcional de la fase: solo se puede adjuntar al iniciarla. */
function FileField({ file, onChange }) {
  const inputRef = useRef(null);
  const handlePick = (event) => {
    const picked = event.target.files?.[0];
    event.target.value = '';
    if (!picked) return;
    const dot = picked.name.lastIndexOf('.');
    const ext = dot === -1 ? '' : picked.name.slice(dot).toLowerCase();
    if (!FILE_EXTENSIONS.includes(ext)) {
      Swal.fire('Archivo no admitido', 'Solo se admiten archivos PDF, Word (.docx) o de texto (.txt).', 'warning');
      return;
    }
    if (picked.size > MAX_FILE_BYTES) {
      Swal.fire('Archivo muy grande', `El archivo no puede superar ${MAX_FILE_MB} MB.`, 'warning');
      return;
    }
    onChange(picked);
  };
  return (
    <div>
      <p className="text-base font-medium text-gray-700 mb-2">
        Archivo <span className="text-gray-400 font-normal">(opcional)</span>
      </p>
      <input ref={inputRef} type="file" accept={FILE_EXTENSIONS.join(',')} onChange={handlePick}
        className="hidden" aria-label="Adjuntar archivo" />
      {file ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-300 px-4 py-3">
          <div className="min-w-0">
            <p className="text-base text-gray-800 break-words">{file.name}</p>
            <p className="text-sm text-gray-500">{formatFileSize(file.size)}</p>
          </div>
          <button type="button" onClick={() => onChange(null)} className={BTN_SMALL}>Quitar</button>
        </div>
      ) : (
        <button type="button" onClick={() => inputRef.current?.click()} className={`${BTN_OUTLINE} w-full sm:w-auto`}>
          Adjuntar archivo
        </button>
      )}
      <p className="text-sm text-gray-500 mt-2 leading-relaxed">
        PDF, Word (.docx) o texto (.txt), hasta {MAX_FILE_MB} MB. El asistente lo usa como contexto.
        Solo se puede adjuntar un archivo y unicamente ahora, al iniciar.
      </p>
    </div>
  );
}

/** Una sesion de una fase dentro del detalle de la audiencia. */
function RunRow({ run, selected, onToggle, showName }) {
  return (
    <li className={`rounded-lg border p-3 ${selected ? 'border-legalBlue bg-blue-50/50' : 'border-gray-100 bg-gray-50'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-gray-700">
          {showName ? `${run.name} · ` : ''}{formatDateTime(run.started_at || run.created_at)}
        </p>
        <RunBadge status={run.status} />
      </div>
      <p className="text-xs text-gray-500 mt-1">
        {run.transcription_count} intervenciones · {run.question_count} preguntas · {run.alert_count} alertas
      </p>
      {run.file && <p className="text-xs text-gray-500 mt-1 break-words">Archivo: {run.file.name}</p>}
      {run.summary && <p className="text-sm text-gray-600 mt-2 leading-relaxed">{run.summary}</p>}
      <button type="button" onClick={() => onToggle(run.id)} className={`${BTN_SMALL} mt-2`}>
        {selected ? 'Ver toda la audiencia' : 'Ver solo esta sesion'}
      </button>
    </li>
  );
}

// =================== Portada: hero + login ===================
function HeroDemo() {
  const reducedMotion = usePrefersReducedMotion();
  const [index, setIndex] = useState(0);
  const [showQuestion, setShowQuestion] = useState(false);
  const scenario = DEMO_SCENARIOS[index];
  const { shown, done } = useTypewriter(scenario.transcript, reducedMotion);
  useEffect(() => {
    setShowQuestion(false);
    if (!done) return undefined;
    const reveal = setTimeout(() => setShowQuestion(true), reducedMotion ? 0 : 800);
    const next = reducedMotion ? null : setTimeout(() => setIndex((c) => (c + 1) % DEMO_SCENARIOS.length), 6500);
    return () => { clearTimeout(reveal); if (next) clearTimeout(next); };
  }, [done, index, reducedMotion]);
  const status = showQuestion
    ? { state: 'listening', message: 'Pregunta lista' }
    : done
      ? { state: 'thinking', message: 'Analizando lo ultimo que se dijo...' }
      : { state: 'listening', message: 'Escuchando la audiencia...' };
  return (
    <div>
      <div className="bg-white text-gray-800 rounded-lg p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <p className="text-sm text-gray-500">Transcripcion en vivo</p>
          <p className="flex items-center gap-2 text-sm text-gray-500" aria-live="polite">
            <span className={`w-2 h-2 rounded-full shrink-0 ${STATUS_DOT[status.state]}`} />
            {status.message}
          </p>
        </div>
        <p className="text-lg leading-relaxed min-h-32">
          {shown}
          {!done && <span className="inline-block w-0.5 h-5 bg-legalBlue ml-0.5 align-middle animate-pulse" />}
        </p>
        <div className={`mt-3 rounded-lg border border-emerald-100 bg-emerald-50 p-4 transition-all duration-500 ${showQuestion ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'}`}
          aria-hidden={!showQuestion}>
          <p className="text-lg leading-snug text-gray-900">{scenario.question}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 mt-5">
        <span className="text-base text-blue-100 mr-1">Prueba con otro caso:</span>
        {DEMO_SCENARIOS.map((item, i) => (
          <button key={item.id} type="button" onClick={() => setIndex(i)} aria-pressed={i === index}
            className={`rounded-lg border px-4 py-2 text-base transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white ${i === index ? 'bg-white text-legalBlue border-white' : 'border-white/40 text-white hover:bg-white/10'}`}>
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// =================== Landing publica (landing.html) ===================
// Se muestra en un iframe para que sus estilos/scripts no choquen con Tailwind ni con la app.
function LandingFrame({ onNavigate }) {
  const handleLoad = (event) => {
    const doc = event.currentTarget.contentDocument;
    if (!doc) return;
    doc.addEventListener('click', (e) => {
      const el = e.target.closest?.('[data-route], a[href]');
      if (!el) return;
      const target = el.getAttribute('data-route') || el.getAttribute('href');
      const route = LANDING_ROUTE_ALIASES[target] || (ROUTES.includes(target) ? target : null);
      if (route) { e.preventDefault(); onNavigate(route); return; }
      // Enlaces externos: pestana nueva (el resto, como #seccion, mailto: o tel:, funciona normal)
      if (el.tagName === 'A' && /^https?:\/\//i.test(target) && new URL(target).origin !== window.location.origin) {
        e.preventDefault();
        window.open(target, '_blank', 'noopener,noreferrer');
      }
    });
  };
  return (
    <iframe src={LANDING_SRC} title="LitigaDigital" onLoad={handleLoad}
      className="fixed inset-0 w-full h-full border-0 bg-white" />
  );
}

// =================== Login (ruta /login) ===================
function LoginPage({ onLogin, onBack }) {
  const [form, setForm] = useState({ correo: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const emailRef = useRef(null);
  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try { await onLogin(form.correo.trim(), form.password); }
    catch (err) { setError(err.message); setLoading(false); }
  };
  return (
    <div className="min-h-screen flex flex-col bg-white">
      <main className="flex-1 grid lg:grid-cols-2">
        <section className="bg-legalBlue text-white px-6 sm:px-12 lg:px-16 py-12 lg:py-16 flex items-center">
          <div className="w-full max-w-xl mx-auto">
            <h1 className="text-4xl sm:text-5xl font-semibold leading-tight tracking-tight">Bienvenido a LitigaDigital</h1>
            <p className="mt-5 text-lg sm:text-xl text-blue-100 leading-relaxed">
              Escucha la audiencia en vivo y te sugiere la siguiente pregunta, mientras tu te concentras en el caso.
            </p>
            <div className="mt-10">
              <HeroDemo />
            </div>
          </div>
        </section>
        <section className="bg-gray-50 px-6 sm:px-12 lg:px-16 py-12 lg:py-16 flex items-center justify-center">
          <div className={`${CARD} w-full max-w-md p-6 sm:p-8`}>
            <h2 className="text-2xl font-semibold text-gray-800">Iniciar sesion</h2>
            <p className="text-base text-gray-500 mt-1 mb-6">Ingresa con la cuenta que te asigno el administrador.</p>
            <form onSubmit={handleSubmit} className="space-y-5" noValidate>
              <div>
                <label htmlFor="login_correo" className="block text-base font-medium text-gray-700 mb-2">Correo</label>
                <input id="login_correo" ref={emailRef} type="email" autoComplete="username" required
                  value={form.correo} onChange={(e) => setForm({ ...form, correo: e.target.value })}
                  className={INPUT} placeholder="Ingrese su correo electronico" />
              </div>
              <div>
                <label htmlFor="login_password" className="block text-base font-medium text-gray-700 mb-2">Contrasena</label>
                <div className="relative">
                  <input id="login_password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required
                    value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })}
                    className={`${INPUT} pr-24`} placeholder="Ingrese su contrasena" />
                  <button type="button" onClick={() => setShowPassword((p) => !p)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-3 py-2 text-sm text-gray-500 hover:text-gray-800 hover:bg-gray-100">
                    {showPassword ? 'Ocultar' : 'Mostrar'}
                  </button>
                </div>
              </div>
              {error && (
                <p role="alert" className="rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-base text-red-700">{error}</p>
              )}
              <button type="submit" disabled={loading} className={`${BTN_GREEN} w-full`}>
                {loading ? 'Ingresando...' : 'Ingresar'}
              </button>
            </form>
            <p className="text-sm text-gray-500 mt-6 leading-relaxed">No tiene cuenta? Solicitela al administrador.</p>
            <button type="button" onClick={onBack}
              className="mt-4 text-sm text-legalBlue underline hover:text-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-legalBlue rounded">
              Volver al inicio
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}

// =================== Encabezado de la aplicacion ===================
function AppHeader({ user, currentView, isLive, caseName, onNavigate, onLogout }) {
  const isAdmin = user.rol === 'admin';
  const isUsersTab = currentView === 'users';
  const tabClass = (active) =>
    `rounded-lg px-4 py-2 text-base transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-legalBlue ${active ? 'bg-blue-50 text-legalBlue font-medium' : 'text-gray-600 hover:bg-gray-100'}`;
  return (
    <header className="mb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl sm:text-3xl font-semibold text-legalBlue tracking-tight">Asistente de audiencias</h1>
        <div className="flex items-center gap-3 min-w-0">
          <p className="text-base text-gray-600 truncate">
            {user.nombre}
            {isAdmin && <span className="text-gray-400"> (administrador)</span>}
          </p>
          <button onClick={onLogout} className={BTN_SMALL}>Cerrar sesion</button>
        </div>
      </div>
      {isLive ? (
        <p className="inline-flex items-center gap-2 text-base text-gray-600 mt-4 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 shrink-0" />
          <span className="truncate">Grabando: {caseName}</span>
        </p>
      ) : (
        <nav className="flex gap-2 mt-5" aria-label="Secciones">
          <button onClick={() => onNavigate('list')} className={tabClass(!isUsersTab)}>Audiencias</button>
          {isAdmin && <button onClick={() => onNavigate('users')} className={tabClass(isUsersTab)}>Clientes</button>}
        </nav>
      )}
    </header>
  );
}

// =================== Panel de clientes (solo administrador) ===================
function UserBadges({ user }) {
  return (
    <div className="flex flex-wrap gap-2">
      <span className={`rounded-lg border px-2.5 py-1 text-sm ${user.activo ? 'bg-emerald-50 border-emerald-100 text-emerald-700' : 'bg-gray-100 border-gray-200 text-gray-600'}`}>
        {user.activo ? 'Activo' : 'Inactivo'}
      </span>
      {!user.suscripcion_activa && (
        <span className="rounded-lg border border-red-100 bg-red-50 px-2.5 py-1 text-sm text-red-700">Vencida</span>
      )}
    </div>
  );
}
function UserActions({ user, onEdit, onToggle, onResetPassword }) {
  return (
    <div className="flex flex-wrap gap-2">
      <button onClick={() => onEdit(user)} className={BTN_SMALL}>Editar</button>
      <button onClick={() => onToggle(user)} className={`${BTN_SMALL} ${user.activo ? 'text-red-700' : 'text-emerald-700'}`}>
        {user.activo ? 'Desactivar' : 'Activar'}
      </button>
      <button onClick={() => onResetPassword(user)} className={BTN_SMALL}>Nueva contrasena</button>
    </div>
  );
}
function UserFormModal({ mode, user, onSubmit, onClose }) {
  const isEdit = mode === 'edit';
  const [form, setForm] = useState(() =>
    isEdit
      ? { nombre: user.nombre, correo: user.correo, vencimiento: user.vencimiento || '', activo: user.activo }
      : { nombre: '', correo: '', vencimiento: getDateInputValue(DEFAULT_SUBSCRIPTION_DAYS), activo: true });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const handleSubmit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try { await onSubmit(form); }
    catch (err) { setError(err.message); setSaving(false); }
  };
  return (
    <Modal title={isEdit ? 'Editar cliente' : 'Nuevo cliente'} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label htmlFor="user_nombre" className="block text-base font-medium text-gray-700 mb-2">Nombre</label>
          <input id="user_nombre" type="text" required autoFocus maxLength={120} value={form.nombre}
            onChange={(e) => setForm({ ...form, nombre: e.target.value })} className={INPUT} placeholder="Nombre completo" />
        </div>
        <div>
          <label htmlFor="user_correo" className="block text-base font-medium text-gray-700 mb-2">Correo</label>
          <input id="user_correo" type="email" required maxLength={160} value={form.correo}
            onChange={(e) => setForm({ ...form, correo: e.target.value })} className={INPUT} placeholder="cliente@correo.com" />
        </div>
        <div>
          <label htmlFor="user_vencimiento" className="block text-base font-medium text-gray-700 mb-2">Vencimiento de la suscripcion</label>
          <input id="user_vencimiento" type="date" required value={form.vencimiento}
            onChange={(e) => setForm({ ...form, vencimiento: e.target.value })} className={INPUT} />
          <p className="text-sm text-gray-500 mt-2">El cliente podra crear audiencias hasta el final de este dia.</p>
        </div>
        <label className="flex items-start gap-3 cursor-pointer">
          <input type="checkbox" checked={form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })}
            className="mt-1 w-5 h-5 accent-emerald-600" />
          <span className="text-base text-gray-700">
            Cliente activo
            <span className="block text-sm text-gray-500">Si esta inactivo, no puede iniciar sesion.</span>
          </span>
        </label>
        {!isEdit && (
          <p className="rounded-lg bg-gray-50 border border-gray-200 px-4 py-3 text-sm text-gray-600 leading-relaxed">
            La contrasena se genera automaticamente y se mostrara una sola vez al guardar.
          </p>
        )}
        {error && <p role="alert" className="rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-base text-red-700">{error}</p>}
        <div className="flex flex-col-reverse sm:flex-row gap-3 pt-2">
          <button type="button" onClick={onClose} className={BTN_OUTLINE}>Cancelar</button>
          <button type="submit" disabled={saving} className={`${BTN_PRIMARY} sm:flex-1`}>
            {saving ? 'Guardando...' : isEdit ? 'Guardar cambios' : 'Crear cliente'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function CredentialsModal({ credentials, onClose }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try { await navigator.clipboard.writeText(credentials.password); setCopied(true); }
    catch { setCopied(false); Swal.fire('No se pudo copiar', 'Selecciona la contrasena y copiala manualmente.', 'info'); }
  };
  return (
    <Modal title={credentials.title} onClose={onClose}>
      <p className="text-base text-gray-600 leading-relaxed mb-5">
        Entrega estos datos a <strong className="font-medium text-gray-800">{credentials.nombre}</strong>. Por seguridad,
        la contrasena no se volvera a mostrar.
      </p>
      <dl className="rounded-lg border border-gray-200 divide-y divide-gray-200 text-base">
        <div className="px-4 py-3">
          <dt className="text-sm text-gray-400">Correo</dt>
          <dd className="text-gray-800 mt-1 break-all">{credentials.correo}</dd>
        </div>
        <div className="px-4 py-3">
          <dt className="text-sm text-gray-400">Contrasena</dt>
          <dd className="text-gray-900 mt-1 text-xl font-mono tracking-wide break-all select-all">{credentials.password}</dd>
        </div>
      </dl>
      <div className="flex flex-col-reverse sm:flex-row gap-3 mt-6">
        <button onClick={onClose} className={BTN_OUTLINE}>Cerrar</button>
        <button onClick={handleCopy} className={`${BTN_GREEN} sm:flex-1`}>{copied ? 'Contrasena copiada' : 'Copiar contrasena'}</button>
      </div>
    </Modal>
  );
}
function UsersPanel({ apiFetch }) {
  const [users, setUsers] = useState([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [formModal, setFormModal] = useState(null);
  const [credentials, setCredentials] = useState(null);
  const reload = () => setRefreshKey((k) => k + 1);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        setLoading(true);
        const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE), search });
        const data = await apiFetch(`/api/users?${params}`);
        if (cancelled) return;
        setUsers(data.data);
        setPagination({ total: data.pagination.total, totalPages: data.pagination.totalPages || 1 });
      } catch (error) { if (!cancelled) Swal.fire('Error', error.message, 'error'); }
      finally { if (!cancelled) setLoading(false); }
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [apiFetch, page, search, refreshKey]);
  const handleSave = async (form) => {
    const isEdit = formModal.mode === 'edit';
    const data = await apiFetch(isEdit ? `/api/users/${formModal.user.id}` : '/api/users', {
      method: isEdit ? 'PUT' : 'POST', body: JSON.stringify(form)
    });
    setFormModal(null);
    reload();
    if (isEdit) showToast('Cliente actualizado');
    else setCredentials({ title: 'Cliente creado', nombre: data.user.nombre, correo: data.user.correo, password: data.temporaryPassword });
  };
  const handleToggle = async (user) => {
    const nextActive = !user.activo;
    const result = await Swal.fire({
      title: nextActive ? 'Activar cliente?' : 'Desactivar cliente?',
      text: nextActive ? `${user.nombre} podra iniciar sesion de nuevo.` : `${user.nombre} no podra iniciar sesion hasta que lo actives.`,
      icon: 'question', showCancelButton: true, confirmButtonColor: BLUE, cancelButtonColor: '#6b7280',
      confirmButtonText: nextActive ? 'Activar' : 'Desactivar', cancelButtonText: 'Cancelar'
    });
    if (!result.isConfirmed) return;
    try {
      await apiFetch(`/api/users/${user.id}/status`, { method: 'PATCH', body: JSON.stringify({ activo: nextActive }) });
      reload();
      showToast(nextActive ? 'Cliente activado' : 'Cliente desactivado');
    } catch (error) { Swal.fire('Error', error.message, 'error'); }
  };
  const handleResetPassword = async (user) => {
    const result = await Swal.fire({
      title: 'Generar nueva contrasena?',
      text: `La contrasena actual de ${user.nombre} dejara de funcionar.`,
      icon: 'warning', showCancelButton: true, confirmButtonColor: BLUE, cancelButtonColor: '#6b7280',
      confirmButtonText: 'Generar', cancelButtonText: 'Cancelar'
    });
    if (!result.isConfirmed) return;
    try {
      const data = await apiFetch(`/api/users/${user.id}/reset-password`, { method: 'POST' });
      setCredentials({ title: 'Nueva contrasena', nombre: data.user.nombre, correo: data.user.correo, password: data.temporaryPassword });
    } catch (error) { Swal.fire('Error', error.message, 'error'); }
  };
  const actions = { onEdit: (user) => setFormModal({ mode: 'edit', user }), onToggle: handleToggle, onResetPassword: handleResetPassword };
  return (
    <section className={`${CARD} p-5 sm:p-8`}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
        <div>
          <h2 className="text-xl sm:text-2xl font-semibold text-gray-800">Clientes</h2>
          <p className="text-base text-gray-500 mt-1">Crea cuentas y controla su suscripcion.</p>
        </div>
        <button onClick={() => setFormModal({ mode: 'create' })} className={`${BTN_PRIMARY} w-full sm:w-auto`}>Nuevo cliente</button>
      </div>
      <div className="mb-6">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }}
          placeholder="Buscar por nombre o correo" label="Buscar clientes" />
        <p className="text-sm text-gray-500 mt-2">{pagination.total} cliente(s) encontrado(s)</p>
      </div>
      {loading ? (
        <p className="py-12 text-center text-base text-gray-500">Cargando clientes...</p>
      ) : users.length === 0 ? (
        <div className="border border-dashed border-gray-300 rounded-lg">
          <EmptyState title={search ? 'No hay clientes con ese dato' : 'Aun no hay clientes'}
            text={search ? 'Prueba con otro nombre o correo.' : 'Crea el primero con el boton «Nuevo cliente».'} />
        </div>
      ) : (
        <>
          <div className="hidden md:block overflow-x-auto border border-gray-200 rounded-lg">
            <table className="w-full text-left text-base">
              <thead className="bg-gray-50 text-sm text-gray-500">
                <tr>
                  <th scope="col" className="px-5 py-3 font-medium">Cliente</th>
                  <th scope="col" className="px-5 py-3 font-medium">Vencimiento</th>
                  <th scope="col" className="px-5 py-3 font-medium">Estado</th>
                  <th scope="col" className="px-5 py-3 font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {users.map((user) => (
                  <tr key={user.id} className="align-middle">
                    <td className="px-5 py-4">
                      <p className="font-medium text-gray-800">{user.nombre}</p>
                      <p className="text-sm text-gray-500 break-all">{user.correo}</p>
                    </td>
                    <td className={`px-5 py-4 whitespace-nowrap ${user.suscripcion_activa ? 'text-gray-700' : 'text-red-700'}`}>
                      {formatDateOnly(user.vencimiento)}
                    </td>
                    <td className="px-5 py-4"><UserBadges user={user} /></td>
                    <td className="px-5 py-4"><UserActions user={user} {...actions} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="md:hidden space-y-3">
            {users.map((user) => (
              <article key={user.id} className="border border-gray-200 rounded-lg p-4 space-y-3">
                <div>
                  <p className="text-lg font-medium text-gray-800 break-words">{user.nombre}</p>
                  <p className="text-base text-gray-500 break-all">{user.correo}</p>
                </div>
                <p className={`text-base ${user.suscripcion_activa ? 'text-gray-600' : 'text-red-700'}`}>
                  Vence: {formatDateOnly(user.vencimiento)}
                </p>
                <UserBadges user={user} />
                <UserActions user={user} {...actions} />
              </article>
            ))}
          </div>
          <Pagination page={page} totalPages={pagination.totalPages} onChange={setPage} />
        </>
      )}
      {formModal && <UserFormModal mode={formModal.mode} user={formModal.user} onSubmit={handleSave} onClose={() => setFormModal(null)} />}
      {credentials && <CredentialsModal credentials={credentials} onClose={() => setCredentials(null)} />}
    </section>
  );
}

// =================== Componente Principal ===================
function App() {
  // -- Autenticacion --
  const [authUser, setAuthUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  // -- Navegacion --
  const [route, setRoute] = useState(getRoute);
  const [currentView, setCurrentView] = useState('list');
  // -- Historial --
  const [sessionsList, setSessionsList] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalSessions, setTotalSessions] = useState(0);
  const [loadingSessions, setLoadingSessions] = useState(false);
  // -- Sesion en vivo --
  const [session, setSession] = useState(null);
  const [transcription, setTranscription] = useState([]);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [aiFeed, setAiFeed] = useState([]);
  const [aiStatus, setAiStatus] = useState(INITIAL_AI_STATUS);
  // -- Sesion en vivo: cada sesion es UNA fase de la audiencia --
  const [livePhase, setLivePhase] = useState(null);
  // -- Detalle de una audiencia pasada --
  const [selectedSession, setSelectedSession] = useState(null);
  const [sessionDetails, setSessionDetails] = useState([]);
  const [sessionFeed, setSessionFeed] = useState([]);
  const [detailPhases, setDetailPhases] = useState([]);
  const [phaseOptions, setPhaseOptions] = useState([]);
  const [phaseInProgress, setPhaseInProgress] = useState(false);
  const [detailRunFilter, setDetailRunFilter] = useState('all');
  const [loadingDetails, setLoadingDetails] = useState(false);
  // -- Formulario (formPhase: se esta iniciando una fase de una audiencia ya existente) --
  const [formData, setFormData] = useState(INITIAL_FORM);
  const [formPhase, setFormPhase] = useState(null);
  // -- Referencias mutables --
  const tokenRef = useRef(readToken());
  const logoutRef = useRef(null);
  const liveRef = useRef(false);
  const socketRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const isStoppingRef = useRef(false);
  const transcriptEndRef = useRef(null);

  const canStartSessions = authUser?.rol === 'admin' || Boolean(authUser?.suscripcion_activa);

  // =================== Rutas ===================
  const navigate = useCallback((to, replace = false) => {
    const current = window.location.pathname.replace(/\/+$/, '') || '/';
    if (current !== to) window.history[replace ? 'replaceState' : 'pushState'](null, '', to);
    setRoute(to);
    window.scrollTo(0, 0);
  }, []);

  // =================== Comunicacion con el backend ===================
  const apiFetch = useCallback(async (path, options = {}) => {
    // Con FormData (archivos) el navegador define el Content-Type y el limite del multipart.
    const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const response = await fetch(`${BACKEND_URL}${path}`, {
      ...options,
      headers: {
        ...(isForm ? {} : { 'Content-Type': 'application/json' }),
        ...(tokenRef.current ? { Authorization: `Bearer ${tokenRef.current}` } : {}),
        ...options.headers
      }
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && tokenRef.current) {
      logoutRef.current?.({ expired: true });
      throw new Error(data.error || 'Tu sesion expiro. Inicia sesion de nuevo.');
    }
    if (!response.ok) throw new Error(data.error || 'Ocurrio un error inesperado.');
    return data;
  }, []);

  // =================== Efectos ===================
  useEffect(() => {
    const restoreSession = async () => {
      if (!tokenRef.current) { setAuthLoading(false); return; }
      try {
        const data = await apiFetch('/api/auth/me');
        setAuthUser(data.user);
      } catch {
        tokenRef.current = null;
        saveToken(null);
      } finally { setAuthLoading(false); }
    };
    restoreSession();
  }, [apiFetch]);

  // Botones atras/adelante del navegador. Con una fase en curso no se permite salir de /app.
  useEffect(() => {
    const onPopState = () => {
      const next = getRoute();
      if (liveRef.current && next !== '/app') {
        window.history.pushState(null, '', '/app');
        showToast('Finaliza la fase en curso antes de salir.', 'warning');
        return;
      }
      setRoute(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Proteccion de rutas: /app exige sesion y /login no tiene sentido si ya hay sesion.
  useEffect(() => {
    if (authLoading) return;
    if (route === '/login' && authUser) navigate('/app', true);
    else if (route === '/app' && !authUser) navigate('/login', true);
  }, [authLoading, authUser, route, navigate]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') mediaRecorderRef.current.stop();
      if (socketRef.current) {
        socketRef.current.emit('stop_session');
        socketRef.current.disconnect();
      }
      if (streamRef.current) streamRef.current.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    if (!authUser || currentView !== 'list') return;
    const timeoutId = setTimeout(() => { fetchSessions(currentPage, searchTerm); }, 300);
    return () => clearTimeout(timeoutId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser, currentView, currentPage, searchTerm]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [transcription, interimTranscript]);

  // =================== Autenticacion ===================
  const iniciarSesion = async (correo, password) => {
    const data = await apiFetch('/api/auth/login', {
      method: 'POST', body: JSON.stringify({ correo, password })
    });
    tokenRef.current = data.token;
    saveToken(data.token);
    setCurrentView('list');
    setAuthUser(data.user);
    navigate('/app', true);
  };

  // =================== Historial ===================
  const fetchSessions = async (page = currentPage, search = searchTerm) => {
    try {
      setLoadingSessions(true);
      const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE), search });
      const response = await apiFetch(`/api/sessions?${params}`);
      setSessionsList(response.data);
      setTotalPages(response.pagination.totalPages || 1);
      setTotalSessions(response.pagination.total);
    } catch (error) {
      console.error('[FRONTEND] Error cargando historial:', error);
      Swal.fire('Error', 'No fue posible cargar el historial.', 'error');
    } finally { setLoadingSessions(false); }
  };

  const verDetalles = async (sessionId) => {
    try {
      setLoadingDetails(true);
      setSessionDetails([]);
      setSessionFeed([]);
      setDetailPhases([]);
      setPhaseOptions([]);
      setPhaseInProgress(false);
      setDetailRunFilter('all');
      setSelectedSession(null);
      const data = await apiFetch(`/api/sessions/${sessionId}`);
      setSelectedSession(data.session);
      setDetailPhases(data.phases || []);
      setPhaseOptions(data.phase_options || []);
      setPhaseInProgress(Boolean(data.phase_in_progress));
      setSessionDetails(data.transcriptions);
      setSessionFeed(buildFeedFromDetails(data.ai_questions, data.ai_alerts));
      setCurrentView('detail');
    } catch (error) {
      console.error('[FRONTEND] Error consultando audiencia:', error);
      Swal.fire('Error', error.message, 'error');
    } finally { setLoadingDetails(false); }
  };

  // =================== Archivos (desde el detalle) ===================
  const descargarArchivo = async (file) => {
    try {
      const response = await fetch(`${BACKEND_URL}/api/files/${file.id}`, {
        headers: { Authorization: `Bearer ${tokenRef.current}` }
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'No fue posible descargar el archivo.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { Swal.fire('Error', error.message, 'error'); }
  };

  // =================== Iniciar otra fase (desde el detalle) ===================
  const iniciarFase = (option) => {
    if (!canStartSessions) {
      Swal.fire('Suscripcion vencida',
        'Tu suscripcion no esta vigente. Contacta al administrador para renovarla.', 'warning');
      return;
    }
    setFormData({ ...INITIAL_FORM });
    setFormPhase({ key: option.key, name: option.name, session: selectedSession });
    setCurrentView('form');
  };

  // =================== Temporizador de limite de sesion ===================
  const iniciarTemporizador = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      Swal.fire({
        title: 'Limite de tiempo alcanzado',
        text: `Han pasado ${MAX_SESSION_MINUTES} minutos. Quieres seguir grabando? Si no respondes, se detendra.`,
        icon: 'warning', showCancelButton: true, confirmButtonColor: BLUE, cancelButtonColor: '#6b7280',
        confirmButtonText: 'Seguir grabando', cancelButtonText: 'Detener',
        timer: 15000, timerProgressBar: true
      }).then((result) => {
        if (result.isConfirmed) iniciarTemporizador();
        else detenerAudiencia();
      });
    }, MAX_SESSION_MS);
  };

  // =================== Captura de audio ===================
  const capturarAudio = async (source) => {
    if (source === 'mic') {
      return navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
    }
    return navigator.mediaDevices.getDisplayMedia({
      video: true, audio: { suppressLocalAudioPlayback: false },
      systemAudio: 'include', windowAudio: 'system',
      selfBrowserSurface: 'exclude', surfaceSwitching: 'include'
    });
  };

  /** Conecta Socket.IO (con el token) y registra los eventos del asistente. */
  const conectarSocket = () => {
    const socket = io(BACKEND_URL, {
      auth: { token: tokenRef.current },
      transports: ['websocket', 'polling']
    });
    socketRef.current = socket;

    // -- Transcripcion en vivo (solo definitivas se guardan; las parciales no) --
    socket.on('new_transcription', ({ text, isFinal }) => {
      if (isFinal) {
        setTranscription((prev) => [...prev, { text }]);
        setInterimTranscript('');
      } else {
        setInterimTranscript(text);
      }
    });

    // -- Estado del asistente --
    socket.on('ai_status', (status) => {
      setAiStatus({ state: status.state || 'listening', message: status.message });
    });

    // -- Linea de tiempo del asistente (lo mas reciente primero) --
    const addFeedItem = (item) => {
      setAiFeed((prev) => (prev.some((e) => e.key === item.key) ? prev : [item, ...prev]));
    };
    socket.on('new_question', (question) => {
      addFeedItem({ ...question, kind: 'question', key: `q-${question.id}`, variants: question.variants || [] });
    });
    socket.on('new_alert', (alert) => {
      addFeedItem({ ...alert, key: `a-${alert.id}` });
    });

    // -- Errores durante la sesion --
    socket.on('session_error', (err) => {
      console.error('[FRONTEND] Error de sesion:', err);
      setAiStatus({ state: 'error', message: err.message });
    });

    // -- Si el servidor cierra la transcripcion por su cuenta, la fase ya quedo guardada:
    //    se cierra la pantalla en vivo. (Durante el arranque o al finalizar manualmente se ignora.)
    socket.on('session_stopped', (info) => {
      if (!isStoppingRef.current) detenerAudiencia(info);
    });
    return socket;
  };

  const esperarSesionLista = (socket) =>
    new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Tiempo de espera agotado al conectar con Deepgram.'));
      }, 20000);
      socket.once('session_ready', (msg) => { clearTimeout(timeout); resolve(msg); });
      socket.once('session_error', (err) => { clearTimeout(timeout); reject(new Error(err.message)); });
      socket.once('connect_error', (err) => {
        clearTimeout(timeout);
        reject(new Error(err.message || 'No fue posible conectar con el servidor.'));
      });
    });

  // =================== Iniciar audiencia (o una fase de una audiencia existente) ===================
  const iniciarAudiencia = async (e) => {
    e.preventDefault();
    if (!canStartSessions) {
      return Swal.fire('Suscripcion vencida',
        'Tu suscripcion no esta vigente. Contacta al administrador para renovarla.', 'warning');
    }
    if (!formPhase) {
      if (!formData.case_name.trim()) return Swal.fire('Falta el nombre', 'Escribe el nombre de la audiencia.', 'error');
      if (!formData.tipo) return Swal.fire('Falta el tipo', 'Selecciona el tipo de audiencia.', 'error');
    }

    let stream = null;
    let startedSessionId = null;
    try {
      stream = await capturarAudio(formData.audioSource);
      streamRef.current = stream;
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks.length) {
        throw new Error('No se detecto audio. Comparte una pestana de Chrome con audio y activa la opcion "Compartir audio".');
      }

      // Una audiencia nueva empieza SIEMPRE con el interrogatorio; las demas fases las valida el servidor.
      const body = new FormData();
      if (formPhase) {
        body.append('phase', formPhase.key);
      } else {
        body.append('case_name', formData.case_name);
        body.append('case_description', formData.case_description);
        body.append('tipo', formData.tipo);
      }
      if (formData.file) {
        body.append('file_name', formData.file.name);
        body.append('file', formData.file);
      }
      const data = await apiFetch(
        formPhase ? `/api/sessions/${formPhase.session.id}/phases` : '/api/sessions',
        { method: 'POST', body });
      const newSession = data.session;
      startedSessionId = newSession.id;
      setSession(newSession);
      setLivePhase({ id: data.phase.id, name: data.phase.name });
      setTranscription([]);
      setInterimTranscript('');
      setAiFeed([]);
      setAiStatus({ state: 'idle', message: 'Conectando con el motor de transcripcion' });

      // Hasta que la audiencia este en vivo, un cierre del servidor no cuenta como finalizacion.
      isStoppingRef.current = true;
      const socket = conectarSocket();
      const readyPromise = esperarSesionLista(socket);
      socket.emit('join_session', { sessionId: newSession.id, phaseId: data.phase.id });
      await readyPromise;

      const mimeType = ['audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
      if (!mimeType) throw new Error('El navegador no soporta grabacion WebM.');
      const mediaRecorder = new MediaRecorder(new MediaStream(audioTracks), {
        mimeType, audioBitsPerSecond: 128000
      });
      mediaRecorderRef.current = mediaRecorder;
      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0 && socket.connected) {
          socket.emit('audio_chunk', { sessionId: newSession.id, data: event.data });
        }
      };
      mediaRecorder.onerror = (event) => console.error('[AUDIO] Error MediaRecorder:', event.error);
      mediaRecorder.start(250);

      isStoppingRef.current = false;
      setCurrentView('session');
      iniciarTemporizador();
      if (data.file && !data.file.readable) {
        Swal.fire({
          toast: true, title: 'Archivo adjuntado',
          text: 'No se pudo leer su contenido, asi que el asistente no lo usara.',
          icon: 'warning', position: 'top-end', timer: 5000, showConfirmButton: false
        });
      } else {
        showToast(`${data.phase.name} iniciado`);
      }
    } catch (error) {
      console.error('[FRONTEND] Error iniciando audiencia:', error);
      if (mediaRecorderRef.current) {
        if (mediaRecorderRef.current.state !== 'inactive') mediaRecorderRef.current.stop();
        mediaRecorderRef.current = null;
      }
      if (stream) stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      if (socketRef.current) { socketRef.current.disconnect(); socketRef.current = null; }
      // Si ya se habia creado, se descarta el intento vacio para no dejar basura en el historial.
      if (startedSessionId) {
        apiFetch(`/api/sessions/${startedSessionId}/empty-phases`, { method: 'DELETE' }).catch(() => { });
      }
      setLivePhase(null);
      Swal.fire('No se pudo iniciar', error.message, 'error');
    }
  };

  // =================== Finalizar audiencia ===================
  /** Detiene la captura y espera a que el servidor guarde la fase. Devuelve su resultado (o null). */
  const limpiarRecursos = async () => {
    let stopInfo = null;
    if (mediaRecorderRef.current) {
      const recorder = mediaRecorderRef.current;
      if (recorder.state !== 'inactive') {
        await new Promise((resolve) => {
          recorder.addEventListener('stop', resolve, { once: true });
          recorder.stop();
        });
      }
      mediaRecorderRef.current = null;
    }
    if (socketRef.current?.connected) {
      const socket = socketRef.current;
      stopInfo = await new Promise((resolve) => {
        const timeout = setTimeout(() => resolve(null), STOP_WAIT_MS);
        socket.once('session_stopped', (info) => { clearTimeout(timeout); resolve(info); });
        socket.emit('stop_session');
      });
      socket.disconnect();
    }
    socketRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    return stopInfo;
  };

  const detenerAudiencia = async (serverInfo = null) => {
    if (isStoppingRef.current) return;
    isStoppingRef.current = true;
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    const stopInfo = (await limpiarRecursos()) || serverInfo;
    setAiStatus(INITIAL_AI_STATUS);
    setLivePhase(null);
    setCurrentView('list');
    if (stopInfo?.saved === false) {
      Swal.fire({
        toast: true, title: 'No se guardo la fase',
        text: 'No se registro ninguna intervencion.',
        icon: 'warning', position: 'top-end', timer: 4000, showConfirmButton: false
      });
    } else {
      Swal.fire({
        toast: true,
        title: stopInfo?.phase_name ? `${stopInfo.phase_name} finalizado` : 'Audiencia finalizada',
        text: stopInfo ? 'Quedo guardado en el historial.' : 'Se esta guardando en el historial.',
        icon: 'info', position: 'top-end', timer: 3500, showConfirmButton: false
      });
    }
  };

  // =================== Cerrar sesion ===================
  const cerrarSesion = async ({ expired = false } = {}) => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    isStoppingRef.current = true;
    await limpiarRecursos();
    isStoppingRef.current = false;
    tokenRef.current = null;
    saveToken(null);
    setAuthUser(null);
    setCurrentView('list');
    setSessionsList([]);
    setSearchTerm('');
    setCurrentPage(1);
    setSession(null);
    setLivePhase(null);
    setFormPhase(null);
    setAiStatus(INITIAL_AI_STATUS);
    navigate('/login', true);
    if (expired) showToast('Tu sesion expiro. Inicia sesion de nuevo.', 'info');
  };
  logoutRef.current = cerrarSesion;
  liveRef.current = Boolean(session);

  // =================== Formulario ===================
  const abrirFormulario = () => { setFormData(INITIAL_FORM); setFormPhase(null); setCurrentView('form'); };
  const cancelarFormulario = () => {
    const backToDetail = Boolean(formPhase);
    setFormData(INITIAL_FORM);
    setFormPhase(null);
    setCurrentView(backToDetail ? 'detail' : 'list');
  };

  // Datos derivados del detalle
  const detailFiles = detailPhases.filter((run) => run.file);
  const otherRuns = detailPhases.filter((run) => !PHASE_LABEL[run.phase]);

  // =================== Render ===================
  // '/' es publica: se muestra de inmediato, sin esperar la verificacion de sesion
  if (route === '/') return <LandingFrame onNavigate={navigate} />;
  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <p className="text-lg text-gray-500">Cargando...</p>
      </div>
    );
  }
  if (route === '/login') {
    return authUser ? null : <LoginPage onLogin={iniciarSesion} onBack={() => navigate('/')} />;
  }
  if (!authUser) return null; // /app sin sesion: el efecto de proteccion redirige a /login

  return (
    <div className="min-h-screen bg-gray-50 text-gray-800">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-8 py-6 sm:py-10">
        <AppHeader
          user={authUser}
          currentView={currentView}
          isLive={currentView === 'session' && !!session}
          caseName={session ? `${session.case_name}${livePhase ? ` · ${livePhase.name}` : ''}` : undefined}
          onNavigate={setCurrentView}
          onLogout={cerrarSesion}
        />

        {/* ===================== VISTA 1: HISTORIAL ===================== */}
        {currentView === 'list' && (
          <section className={`${CARD} p-5 sm:p-8`}>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
              <div>
                <h2 className="text-xl sm:text-2xl font-semibold text-gray-800">Audiencias</h2>
                <p className="text-base text-gray-500 mt-1">Revisa las audiencias anteriores o empieza una nueva.</p>
              </div>
              <button onClick={abrirFormulario} disabled={!canStartSessions} className={`${BTN_PRIMARY} w-full sm:w-auto`}>
                Nueva audiencia
              </button>
            </div>
            {authUser.rol === 'cliente' && (
              <p role="status"
                className={`mb-6 rounded-lg border px-4 py-3 text-base ${authUser.suscripcion_activa
                  ? 'border-emerald-100 bg-emerald-50 text-emerald-800'
                  : 'border-red-100 bg-red-50 text-red-700'}`}>
                {authUser.suscripcion_activa
                  ? `Tu suscripcion esta vigente hasta el ${formatDateOnly(authUser.vencimiento)}.`
                  : `Tu suscripcion vencio el ${formatDateOnly(authUser.vencimiento)}. Contacta al administrador para renovarla.`}
              </p>
            )}
            <div className="mb-6">
              <SearchInput value={searchTerm} onChange={(v) => { setSearchTerm(v); setCurrentPage(1); }}
                placeholder="Buscar por nombre o descripcion" label="Buscar audiencias" />
              <p className="text-sm text-gray-500 mt-2">{totalSessions} audiencia(s) encontrada(s)</p>
            </div>
            <div className="space-y-3">
              {loadingSessions ? (
                <p className="py-12 text-center text-base text-gray-500">Cargando audiencias...</p>
              ) : sessionsList.length === 0 ? (
                <div className="border border-dashed border-gray-300 rounded-lg">
                  <EmptyState title={searchTerm ? 'No hay audiencias con ese nombre' : 'Aun no hay audiencias'}
                    text={searchTerm ? 'Prueba con otro termino de busqueda.' : 'Cuando inicies una, aparecera aqui.'} />
                </div>
              ) : (
                sessionsList.map((s) => (
                  <article key={s.id}
                    className="border border-gray-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 hover:border-gray-300 transition-colors">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-lg font-semibold text-legalBlue break-words">{s.case_name}</h3>
                        <TipoBadge tipo={s.tipo} />
                      </div>
                      <p className="text-base text-gray-600 mt-1 break-words">{s.case_description || 'Sin descripcion'}</p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-2">
                        {(s.completed_phases || []).length === 0 ? (
                          <span className="text-sm text-gray-400">Sin fases realizadas</span>
                        ) : (
                          PHASES.filter((p) => s.completed_phases.includes(p.key)).map((p) => (
                            <span key={p.key} className="rounded-md bg-emerald-50 border border-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">
                              {p.name}
                            </span>
                          ))
                        )}
                      </div>
                      <p className="text-sm text-gray-400 mt-2">
                        {formatDateTime(s.created_at)}
                        {authUser.rol === 'admin' && s.owner_name && ` · ${s.owner_name}`}
                      </p>
                    </div>
                    <button onClick={() => verDetalles(s.id)} className={`${BTN_OUTLINE} w-full sm:w-auto shrink-0`}>
                      Ver detalles
                    </button>
                  </article>
                ))
              )}
            </div>
            {!loadingSessions && totalSessions > 0 && (
              <Pagination page={currentPage} totalPages={totalPages} onChange={setCurrentPage} />
            )}
          </section>
        )}

        {/* ===================== VISTA 2: FORMULARIO ===================== */}
        {currentView === 'form' && (
          <section className={`${CARD} p-5 sm:p-8 max-w-2xl mx-auto`}>
            <div className="mb-6">
              <h2 className="text-xl sm:text-2xl font-semibold text-gray-800">
                {formPhase ? formPhase.name : 'Nueva audiencia'}
              </h2>
              {formPhase && (
                <p className="text-base text-gray-500 mt-1 break-words">
                  Audiencia: {formPhase.session.case_name}
                  {formPhase.session.tipo && ` · ${AUDIENCE_TYPE_LABEL[formPhase.session.tipo] || formPhase.session.tipo}`}
                </p>
              )}
            </div>
            <form onSubmit={iniciarAudiencia} className="space-y-6">
              {!formPhase && (
                <>
                  <div>
                    <label htmlFor="case_name" className="block text-base font-medium text-gray-700 mb-2">Nombre de la audiencia</label>
                    <input id="case_name" type="text" required value={formData.case_name}
                      onChange={(e) => setFormData({ ...formData, case_name: e.target.value })}
                      className={INPUT} placeholder="Ej. Audiencia preparatoria, Rad. 1234" />
                  </div>
                  <fieldset>
                    <legend className="text-base font-medium text-gray-700 mb-3">Tipo de audiencia</legend>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {AUDIENCE_TYPES.map((type) => (
                        <label key={type.value}
                          className={`flex items-start gap-3 rounded-lg border px-4 py-3 text-base cursor-pointer transition-colors ${formData.tipo === type.value
                            ? 'border-legalBlue bg-blue-50 text-legalBlue'
                            : 'border-gray-300 hover:bg-gray-50'}`}>
                          <input type="radio" name="tipo" value={type.value} required
                            checked={formData.tipo === type.value}
                            onChange={(e) => setFormData({ ...formData, tipo: e.target.value })}
                            className="accent-legalBlue w-4 h-4 mt-1" />
                          <span>
                            {type.label}
                            <span className="block text-sm text-gray-500">{type.hint}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div>
                    <label htmlFor="case_description" className="block text-base font-medium text-gray-700 mb-2">
                      Descripcion del caso <span className="text-gray-400 font-normal">(opcional)</span>
                    </label>
                    <textarea id="case_description" rows={4} value={formData.case_description}
                      onChange={(e) => setFormData({ ...formData, case_description: e.target.value })}
                      className={INPUT}
                      placeholder="Partes, delito o asunto, y lo que quieras que el asistente tenga presente." />
                  </div>
                </>
              )}
              <p className="rounded-lg bg-blue-50 border border-blue-100 px-4 py-3 text-sm text-legalBlue leading-relaxed">
                {formPhase
                  ? `El asistente tendra en cuenta lo dicho en las fases anteriores de esta audiencia. Al finalizar, ${formPhase.name.toLowerCase()} quedara guardado en el historial.`
                  : 'Toda audiencia nueva empieza con el interrogatorio. Al finalizarla, desde el historial podras continuar con el contrainterrogatorio y, despues, con los dos indirectos.'}
              </p>
              <fieldset>
                <legend className="text-base font-medium text-gray-700 mb-3">Fuente de audio</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    { value: 'mic', label: 'Microfono' },
                    { value: 'system', label: 'Audio del equipo' }
                  ].map((option) => (
                    <label key={option.value}
                      className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-base cursor-pointer transition-colors ${formData.audioSource === option.value
                        ? 'border-legalBlue bg-blue-50 text-legalBlue'
                        : 'border-gray-300 hover:bg-gray-50'}`}>
                      <input type="radio" name="audioSource" value={option.value}
                        checked={formData.audioSource === option.value}
                        onChange={(e) => setFormData({ ...formData, audioSource: e.target.value })}
                        className="accent-legalBlue w-4 h-4" />
                      {option.label}
                    </label>
                  ))}
                </div>
                {formData.audioSource === 'system' && (
                  <p className="text-sm text-gray-500 mt-3 leading-relaxed">
                    El navegador te pedira compartir pantalla. Elige la pestana de la reunion y marca la
                    casilla «Compartir audio».
                  </p>
                )}
              </fieldset>
              <FileField file={formData.file} onChange={(file) => setFormData({ ...formData, file })} />
              <div className="flex flex-col-reverse sm:flex-row gap-3 pt-2">
                <button type="button" onClick={cancelarFormulario} className={`${BTN_OUTLINE} sm:w-auto`}>Cancelar</button>
                <button type="submit" className={`${BTN_GREEN} sm:flex-1`}>
                  {formPhase ? `Iniciar ${formPhase.name.toLowerCase()}` : 'Iniciar audiencia'}
                </button>
              </div>
            </form>
          </section>
        )}

        {/* ===================== VISTA 3: SESION EN VIVO ===================== */}
        {currentView === 'session' && (
          <div className="flex flex-col gap-6">
            <div className={`${CARD} p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4`}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-semibold text-gray-800 break-words">{session?.case_name}</h2>
                  <TipoBadge tipo={session?.tipo} />
                  {livePhase && (
                    <span className="inline-flex items-center rounded-md bg-emerald-100 px-2 py-0.5 text-sm font-medium text-emerald-800">
                      {livePhase.name}
                    </span>
                  )}
                </div>
                {session?.case_description && (
                  <p className="text-base text-gray-500 mt-1 break-words">{session.case_description}</p>
                )}
              </div>
              <button onClick={() => detenerAudiencia()} className={`${BTN_DANGER} w-full sm:w-auto shrink-0`}>
                Finalizar audiencia
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Panel izquierdo: transcripcion */}
              <section className={`${CARD} flex flex-col`}>
                <div className="px-5 py-4 border-b border-gray-200">
                  <h2 className="text-lg font-semibold text-gray-800">Transcripcion</h2>
                </div>
                <div className="h-[50vh] lg:h-[65vh] overflow-y-auto p-5 space-y-4">
                  {transcription.length === 0 && !interimTranscript ? (
                    <EmptyState title="Esperando audio" text="Lo que se diga en la audiencia aparecera aqui." />
                  ) : (
                    <>
                      {transcription.map((line, index) => (
                        <p key={index} className="text-lg leading-relaxed text-gray-700">{line.text}</p>
                      ))}
                      {interimTranscript && (
                        <p className="text-lg leading-relaxed text-gray-400 italic">{interimTranscript}</p>
                      )}
                      <div ref={transcriptEndRef} />
                    </>
                  )}
                </div>
              </section>

              {/* Panel derecho: asistente */}
              <section className={`${CARD} flex flex-col`}>
                <div className="px-5 py-4 border-b border-gray-200">
                  <h2 className="text-lg font-semibold text-gray-800">Asistente</h2>
                  <p className="flex items-center gap-2 text-sm text-gray-500 mt-1" aria-live="polite">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${STATUS_DOT[aiStatus.state] || STATUS_DOT.idle}`} />
                    {aiStatus.message}
                  </p>
                </div>
                <AssistantFeed items={aiFeed} status={aiStatus} live
                  listClassName="h-[50vh] lg:h-[60vh] overflow-y-auto p-5 space-y-3" />
              </section>
            </div>
          </div>
        )}

        {/* ===================== VISTA 4: DETALLE ===================== */}
        {currentView === 'detail' && (
          <section className={`${CARD} p-5 sm:p-8`}>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-8">
              <div>
                <h2 className="text-xl sm:text-2xl font-semibold text-gray-800">Detalle de la audiencia</h2>
                <p className="text-base text-gray-500 mt-1">Fases realizadas, transcripcion, sugerencias del asistente y archivos.</p>
              </div>
              <button onClick={() => setCurrentView('list')} className={`${BTN_OUTLINE} w-full sm:w-auto`}>
                Volver al historial
              </button>
            </div>

            {loadingDetails ? (
              <p className="py-16 text-center text-base text-gray-500">Cargando informacion...</p>
            ) : !selectedSession ? (
              <p className="py-16 text-center text-base text-gray-500">No se encontro la audiencia.</p>
            ) : (
              <div className="space-y-8">
                {/* Informacion general */}
                <div className="border border-gray-200 rounded-lg p-5 sm:p-6">
                  <h3 className="text-xl font-semibold text-legalBlue break-words">{selectedSession.case_name}</h3>
                  <p className="text-base text-gray-600 mt-3 leading-relaxed">
                    {selectedSession.case_description || 'Sin descripcion registrada.'}
                  </p>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6 pt-5 border-t border-gray-200 text-base">
                    <div>
                      <dt className="text-sm text-gray-400">Codigo</dt>
                      <dd className="text-gray-700 mt-1">#{selectedSession.id}</dd>
                    </div>
                    <div>
                      <dt className="text-sm text-gray-400">Fecha</dt>
                      <dd className="text-gray-700 mt-1">{formatDateTime(selectedSession.created_at)}</dd>
                    </div>
                    <div>
                      <dt className="text-sm text-gray-400">Tipo</dt>
                      <dd className="text-gray-700 mt-1">
                        {AUDIENCE_TYPE_LABEL[selectedSession.tipo] || selectedSession.tipo || 'Sin tipo'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-sm text-gray-400">Estado</dt>
                      <dd className="text-gray-700 mt-1">{selectedSession.status || 'Sin estado'}</dd>
                    </div>
                    <div>
                      <dt className="text-sm text-gray-400">Archivos asociados</dt>
                      <dd className="text-gray-700 mt-1">{detailFiles.length}</dd>
                    </div>
                    {selectedSession.owner_name && (
                      <div>
                        <dt className="text-sm text-gray-400">Cliente</dt>
                        <dd className="text-gray-700 mt-1 break-words">{selectedSession.owner_name}</dd>
                      </div>
                    )}
                  </dl>
                </div>

                {/* Fases */}
                <div>
                  <div className="mb-4">
                    <h3 className="text-lg font-semibold text-gray-800">Fases</h3>
                    <p className="text-sm text-gray-500 mt-1">
                      Cada fase se realiza en su propia sesion. El contrainterrogatorio se habilita al finalizar el
                      interrogatorio, y los dos indirectos al finalizar ambos.
                    </p>
                    {phaseInProgress && (
                      <p className="text-sm text-amber-700 mt-2">Hay una fase en curso en esta audiencia.</p>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {phaseOptions.map((option) => {
                      const runs = detailPhases.filter((run) => run.phase === option.key);
                      const done = option.times_done > 0;
                      return (
                        <article key={option.key} className="border border-gray-200 rounded-lg p-4 flex flex-col">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-base font-semibold text-gray-800">{option.order}. {option.name}</p>
                            <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${done ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'}`}>
                              {!done ? 'Sin realizar' : option.times_done === 1 ? 'Realizado' : `Realizado ${option.times_done} veces`}
                            </span>
                          </div>
                          {runs.length > 0 && (
                            <ul className="mt-3 space-y-2">
                              {runs.map((run) => (
                                <RunRow key={run.id} run={run} selected={detailRunFilter === run.id}
                                  onToggle={(id) => setDetailRunFilter(detailRunFilter === id ? 'all' : id)} />
                              ))}
                            </ul>
                          )}
                          <div className="mt-auto pt-4">
                            {option.unlocked ? (
                              <button onClick={() => iniciarFase(option)}
                                disabled={!canStartSessions || phaseInProgress}
                                className={`${done ? BTN_OUTLINE : BTN_PRIMARY} w-full`}>
                                {done ? 'Repetir' : 'Iniciar'} {option.name.toLowerCase()}
                              </button>
                            ) : (
                              <p className="text-sm text-gray-500">
                                Disponible al finalizar: {option.missing.join(' y ').toLowerCase()}.
                              </p>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  {otherRuns.length > 0 && (
                    <div className="mt-3 border border-gray-200 rounded-lg p-4">
                      <p className="text-base font-semibold text-gray-800">Otros registros</p>
                      <ul className="mt-3 space-y-2">
                        {otherRuns.map((run) => (
                          <RunRow key={run.id} run={run} showName selected={detailRunFilter === run.id}
                            onToggle={(id) => setDetailRunFilter(detailRunFilter === id ? 'all' : id)} />
                        ))}
                      </ul>
                    </div>
                  )}
                  {detailRunFilter !== 'all' && (
                    <p className="mt-3 text-sm text-legalBlue">
                      Mostrando solo la sesion seleccionada.{' '}
                      <button onClick={() => setDetailRunFilter('all')} className="underline hover:text-blue-800">
                        Ver toda la audiencia
                      </button>
                    </p>
                  )}
                </div>

                {/* Transcripcion filtrada */}
                <div>
                  <h3 className="text-lg font-semibold text-gray-800 mb-4">Transcripcion</h3>
                  <div className="border border-gray-200 rounded-lg max-h-[60vh] overflow-y-auto p-5 sm:p-6">
                    {sessionDetails.length === 0 ? (
                      <EmptyState title="Sin transcripciones" text="Esta audiencia no tiene intervenciones guardadas." />
                    ) : (
                      <div className="space-y-5">
                        {(detailRunFilter === 'all'
                          ? sessionDetails
                          : sessionDetails.filter((d) => d.stage_id === detailRunFilter)
                        ).map((item) => (
                          <div key={item.id}>
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm text-gray-400">{formatDateTime(item.created_at)}</p>
                              {item.stage_name && (
                                <span className="inline-block rounded bg-blue-50 border border-blue-100 px-1.5 py-0.5 text-xs text-legalBlue">
                                  {item.stage_name}
                                </span>
                              )}
                            </div>
                            <p className="text-lg text-gray-700 leading-relaxed whitespace-pre-wrap break-words mt-1">
                              {item.transcript}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Sugerencias del asistente filtradas */}
                <div>
                  <h3 className="text-lg font-semibold text-gray-800 mb-4">Asistente</h3>
                  <div className="border border-gray-200 rounded-lg">
                    <AssistantFeed
                      items={detailRunFilter === 'all'
                        ? sessionFeed
                        : sessionFeed.filter((i) => i.stage_id === detailRunFilter)}
                      live={false}
                      listClassName="max-h-[70vh] overflow-y-auto p-5 space-y-3"
                    />
                  </div>
                </div>

                {/* Archivos asociados */}
                <div>
                  <div className="mb-4">
                    <h3 className="text-lg font-semibold text-gray-800">Archivos asociados</h3>
                    <p className="text-sm text-gray-500 mt-1">
                      Cada fase admite un archivo opcional, que se adjunta al iniciarla y no se puede cambiar despues.
                    </p>
                  </div>
                  {detailFiles.length === 0 ? (
                    <div className="border border-dashed border-gray-300 rounded-lg">
                      <EmptyState title="Sin archivos asociados"
                        text="Ninguna fase de esta audiencia tiene un archivo adjunto." />
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {detailFiles.map((run) => (
                        <article key={run.file.id} className="border border-gray-200 rounded-lg p-4">
                          <p className="text-base font-medium text-gray-800 break-words">{run.file.name}</p>
                          <p className="text-sm text-gray-500 mt-1">
                            {run.name} · {formatFileSize(run.file.size)}
                          </p>
                          {!run.file.readable && (
                            <p className="text-sm text-amber-700 mt-2">
                              El asistente no pudo leer el contenido de este archivo.
                            </p>
                          )}
                          <button onClick={() => descargarArchivo(run.file)} className={`${BTN_SMALL} mt-3`}>
                            Descargar
                          </button>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* ===================== VISTA 5: CLIENTES (SOLO ADMIN) ===================== */}
        {currentView === 'users' && authUser.rol === 'admin' && <UsersPanel apiFetch={apiFetch} />}
      </div>
    </div>
  );
}

export default App;