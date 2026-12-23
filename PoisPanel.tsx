import { useCalmStore } from '../store/calm';
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { originOf, type NearGroup } from '../store/store';
import { haversine, fmtKm } from '../lib/geo';
import { loadPlaceInfo, poiFee, poiSubtitle, type Poi, type PlaceInfo } from '../lib/osm';
import { feeLabel } from '../data/parks';
import { pointInRings } from '../lib/geo';
import { mapsLink } from '../lib/stats';
import { db, uid } from '../lib/db';
import { invalidateSharedHistory } from '../lib/share';
import { Empty, IC, Icon } from './ui';
import { StartChoices } from './TrailsPanel';
import { OutsideBox, RadiusSlider } from './AreaControls';

const GROUPS: { id: NearGroup; label: string; icon: string; empty: string; ph: string }[] = [
  { id: 'food', label: 'Jedzenie', icon: IC.food, empty: 'Brak lokali w tym obszarze.', ph: 'Szukaj knajpy, schroniska…' },
  { id: 'sight', label: 'Atrakcje', icon: IC.star, empty: 'Brak ciekawych miejsc w tym obszarze.', ph: 'Szukaj szczytu, zamku, wodospadu…' },
  { id: 'parking', label: 'Parkingi', icon: IC.car, empty: 'Brak parkingów w tym obszarze.', ph: 'Szukaj parkingu…' },
  { id: 'stay', label: 'Noclegi', icon: IC.bed, empty: 'Brak noclegów w tym obszarze.', ph: 'Szukaj hotelu, pensjonatu…' },
  { id: 'pinned', label: 'Przypięte', icon: IC.pinned, empty: '', ph: '' },
];
const GROUP_ICON: Record<Poi['group'], string> = { food: IC.food, sight: IC.star, parking: IC.car, stay: IC.bed };

export default function PoisPanel() {
  const s = useCalmStore();
  const group = s.nearGroup;
  const g = GROUPS.find((x) => x.id === group)!;
  const origin = originOf(s);
  const [kind, setKind] = useState<string>('');
  const [q, setQ] = useState('');
  useEffect(() => setKind(''), [group]);
  const visited = useLiveQuery(() => db.visits.where('type').equals('place').toArray(), []) ?? [];
  const visitedIds = new Set(visited.map((v) => v.refId));

  const pinned = group === 'pinned';
  const all = useMemo(() => (pinned ? s.pins : s.pois.filter((p) => p.group === group)), [s.pois, s.pins, group]);
  const kinds = useMemo(() => Array.from(new Set(all.map((p) => p.kind))).sort(), [all]);
  const list = useMemo(() => {
    let l = all.map((p) => ({ p, d: origin ? haversine(origin, [p.lat, p.lon]) : 0 }));
    if (kind) l = l.filter((x) => x.p.kind === kind);
    if (q.trim()) {
      const n = q.toLowerCase();
      l = l.filter((x) => x.p.name.toLowerCase().includes(n));
    }
    return pinned ? l : l.sort((a, b) => a.d - b.d).slice(0, 250);
  }, [all, kind, q, origin?.[0], origin?.[1]]);

  const sel = pinned ? s.pins.find((p) => p.id === s.selectedPoiId) : s.pois.find((p) => p.id === s.selectedPoiId && p.group === group);
  if (sel) return <PoiDetail p={sel} visited={visitedIds.has(sel.id)} />;
  const noStart = s.mode === 'plan' && !s.start;
  const ro = s.mode === 'viewer';

  return (
    <div className="panel-inner">
      <div className="p-head">
        <h2>W okolicy</h2>
        {all.length > 0 && <span className="count">{list.length}</span>}
      </div>
      <div className="seg-tabs">
        {GROUPS.map((x) => (
          <button key={x.id} className={group === x.id ? 'on' : ''} onClick={() => s.setNearGroup(x.id)}>
            <Icon d={x.icon} size={18} />
            <span>{x.label}</span>
          </button>
        ))}
      </div>
      {pinned ? (
        <PinnedIntro />
      ) : (
        <OutsideBox />
      )}
      {pinned ? null : noStart ? (
        <StartChoices />
      ) : (
        !s.outside && (
          <>
            {!(ro && s.viewerFollow) && <RadiusSlider />}
            <div className="searchbox">
              <Icon d={IC.search} size={20} />
              <input placeholder={g.ph} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            {kinds.length > 1 && (
              <div className="chips scroll">
                <button className={'chip-btn' + (!kind ? ' on' : '')} onClick={() => setKind('')}>
                  Wszystko
                </button>
                {kinds.map((k) => (
                  <button key={k} className={'chip-btn' + (kind === k ? ' on' : '')} onClick={() => setKind(kind === k ? '' : k)}>
                    {k}
                  </button>
                ))}
              </div>
            )}
          </>
        )
      )}
      {!pinned && !s.loading && !list.length && !s.outside && !noStart && <Empty>{g.empty}</Empty>}
      <ul className="cards">
        {list.map(({ p, d }) => (
          <li key={p.id}>
            <button className="pcard" onClick={() => s.selectPoi(p.id)}>
              <span className={'pic g-' + p.group}>
                <Icon d={GROUP_ICON[p.group]} size={18} />
              </span>
              <span className="tmain">
                <b className="tname">
                  {p.name} {visitedIds.has(p.id) && <span className="chip ok">odwiedzone</span>}
                </b>
                <small className="muted">
                  {poiSubtitle(p)}
                  {origin ? ` · ${fmtKm(d)}` : ''}
                </small>
                {poiFee(p) && <small className="fee-t">{poiFee(p)}</small>}
              </span>
              <Icon d={IC.chev} size={20} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Nagłówek zakładki „Przypięte”: miejsce startu + wyjaśnienie */
function PinnedIntro() {
  const s = useCalmStore();
  const ro = s.mode === 'viewer';
  const st = s.start && s.start.kind !== 'region' ? s.start : null;
  return (
    <>
      {st && (
        <button className="pcard start-card" onClick={() => s.setFocus(st.lat, st.lon, 16)}>
          <span className="pic g-start">
            <Icon d={st.kind === 'parking' ? IC.car : st.kind === 'stay' ? IC.bed : IC.pin} size={18} />
          </span>
          <span className="tmain">
            <small className="muted">Miejsce startu{ro ? ' admina' : ''}</small>
            <b className="tname">{st.label}</b>
          </span>
          <Icon d={IC.map} size={20} />
        </button>
      )}
      {!s.pins.length && (
        <p className="hint">
          {ro
            ? 'Admin nie przypiął jeszcze żadnych miejsc.'
            : 'Otwórz knajpę, atrakcję, parking albo nocleg i kliknij „Przypnij”. Przypięte miejsca są zawsze widoczne na mapie – także u osób oglądających podgląd sesji.'}
        </p>
      )}
    </>
  );
}

function PoiDetail({ p, visited }: { p: Poi; visited: boolean }) {
  const s = useCalmStore();
  const origin = originOf(s);
  const [info, setInfo] = useState<PlaceInfo | null | undefined>(undefined);
  useEffect(() => {
    setInfo(undefined);
    loadPlaceInfo(p)
      .then(setInfo)
      .catch(() => setInfo(null));
  }, [p.id]);
  const park = s.parks.find((pk) => pk.fee && pointInRings([p.lat, p.lon], pk.rings));
  const fee = poiFee(p);
  const t = p.tags;

  const toggleVisited = async () => {
    if (visited) {
      const v = await db.visits.where('refId').equals(p.id).toArray();
      await db.visits.bulkDelete(v.map((x) => x.id));
    } else {
      await db.visits.put({ id: uid(), type: 'place', refId: p.id, name: p.name, category: p.kind, regionId: s.regionId ?? undefined, startedAt: Date.now(), point: [p.lat, p.lon], completed: true });
    }
    invalidateSharedHistory();
  };

  return (
    <div className="panel-inner detail">
      <div className="d-top">
        <button className="round" onClick={() => s.selectPoi(null)} aria-label="Wróć do listy">
          <Icon d={IC.back} size={20} />
        </button>
        <span className="muted">W okolicy</span>
      </div>
      {info?.image && <img className="hero" src={info.image} alt="" loading="lazy" />}
      <h2>{p.name}</h2>
      <p className="muted small">
        {poiSubtitle(p)}
        {origin ? ` · ${fmtKm(haversine(origin, [p.lat, p.lon]))} od startu` : ''}
      </p>
      <div className="act-row">
        {s.mode !== 'viewer' && (
          <button className={'act' + (s.pins.some((x) => x.id === p.id) ? ' done' : '')} onClick={() => s.togglePin(p)}>
            <Icon d={IC.pinned} size={20} />
            <span>{s.pins.some((x) => x.id === p.id) ? 'Przypięte ✓' : 'Przypnij'}</span>
          </button>
        )}
        {s.mode !== 'viewer' && (
          <button className={'act' + (visited ? ' done' : '')} onClick={toggleVisited}>
            <Icon d={IC.check} size={20} />
            <span>{visited ? 'Byłem tu ✓' : 'Byłem tu'}</span>
          </button>
        )}
        <a className="act" href={mapsLink(p.lat, p.lon)} target="_blank" rel="noreferrer">
          <Icon d={IC.ext} size={20} />
          <span>Prowadź</span>
        </a>
        <button className="act" onClick={() => { s.setFocus(p.lat, p.lon, 16); s.setSheet('peek'); }}>
          <Icon d={IC.map} size={20} />
          <span>Na mapie</span>
        </button>
        {s.mode !== 'viewer' && (p.group === 'sight' || p.group === 'stay' || p.group === 'parking') && (
          <button className="act" onClick={() => { s.setMode('plan'); s.setStart({ lat: p.lat, lon: p.lon, label: p.name, kind: p.group === 'parking' ? 'parking' : p.group === 'stay' ? 'stay' : 'place' }); s.setTab('trails'); }}>
            <Icon d={IC.mountain} size={20} />
            <span>Szlaki stąd</span>
          </button>
        )}
      </div>
      <section className="card">
        {info === undefined ? (
          <p className="muted">Wczytuję opis…</p>
        ) : info ? (
          <>
            <p>{info.text.length > 700 ? info.text.slice(0, 700).replace(/\s\S*$/, '') + '…' : info.text}</p>
            {info.url ? (
              <a className="link" href={info.url} target="_blank" rel="noreferrer">
                Więcej: {info.source} ↗
              </a>
            ) : (
              <small className="muted">Źródło: {info.source}</small>
            )}
          </>
        ) : (
          <p className="muted">Brak opisu w otwartych źródłach.</p>
        )}
      </section>
      <section className="card">
        <h3>Koszty i informacje</h3>
        <ul className="facts">
          <li>
            <span>Wstęp</span>
            <b>{fee ?? 'brak danych – sprawdź na miejscu'}</b>
          </li>
          {park?.fee && (
            <li>
              <span>Park narodowy</span>
              <b>
                {park.fee.name}: {feeLabel(park.fee)}
              </b>
            </li>
          )}
          {t.opening_hours && (
            <li>
              <span>Godziny otwarcia</span>
              <b>{t.opening_hours}</b>
            </li>
          )}
          {t.phone && (
            <li>
              <span>Telefon</span>
              <b>
                <a href={'tel:' + t.phone.replace(/\s/g, '')}>{t.phone}</a>
              </b>
            </li>
          )}
          {(t.website || t['contact:website']) && (
            <li>
              <span>Strona</span>
              <b>
                <a href={t.website || t['contact:website']} target="_blank" rel="noreferrer">
                  {(t.website || t['contact:website']).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
                </a>
              </b>
            </li>
          )}
          {t.ele && (
            <li>
              <span>Wysokość</span>
              <b>{Math.round(+t.ele)} m n.p.m.</b>
            </li>
          )}
          {t.outdoor_seating === 'yes' && (
            <li>
              <span>Ogródek</span>
              <b>tak</b>
            </li>
          )}
        </ul>
        <small className="muted">Ceny z OpenStreetMap i tabeli parków – mogą być nieaktualne.</small>
      </section>
    </div>
  );
}

