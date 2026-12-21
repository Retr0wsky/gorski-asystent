import { useCalmStore } from '../store/calm';
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { originOf, useStore } from '../store/store';
import { haversine, fmtKm } from '../lib/geo';
import { loadPlaceInfo, poiFee, poiSubtitle, type Poi, type PlaceInfo } from '../lib/osm';
import { feeLabel } from '../data/parks';
import { pointInRings } from '../lib/geo';
import { mapsLink } from '../lib/stats';
import { db, uid } from '../lib/db';
import { invalidateSharedHistory } from '../lib/share';
import { Empty } from './ui';
import { OutsideBox, RadiusSlider } from './AreaControls';

export default function PoisPanel({ group }: { group: 'food' | 'sight' }) {
  const s = useCalmStore();
  const origin = originOf(s);
  const [kind, setKind] = useState<string>('');
  const [q, setQ] = useState('');
  const visited = useLiveQuery(() => db.visits.where('type').equals('place').toArray(), []) ?? [];
  const visitedIds = new Set(visited.map((v) => v.refId));

  const all = useMemo(() => s.pois.filter((p) => p.group === group), [s.pois, group]);
  const kinds = useMemo(() => Array.from(new Set(all.map((p) => p.kind))).sort(), [all]);
  const list = useMemo(() => {
    let l = all.map((p) => ({ p, d: origin ? haversine(origin, [p.lat, p.lon]) : 0 }));
    if (kind) l = l.filter((x) => x.p.kind === kind);
    if (q.trim()) {
      const n = q.toLowerCase();
      l = l.filter((x) => x.p.name.toLowerCase().includes(n));
    }
    // przy szczytach – ważniejsze te z Wikipedii / wyższe
    return l.sort((a, b) => a.d - b.d).slice(0, 250);
  }, [all, kind, q, origin?.[0], origin?.[1]]);

  const sel = s.pois.find((p) => p.id === s.selectedPoiId && p.group === group);
  if (sel) return <PoiDetail p={sel} visited={visitedIds.has(sel.id)} />;

  return (
    <div className="panel-inner">
      <OutsideBox />
      <div className="filters">
        <RadiusSlider />
        <input className="search" placeholder={group === 'food' ? 'Szukaj knajpy, schroniska…' : 'Szukaj szczytu, zamku, wodospadu…'} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="row wrap">
          <button className={'toggle' + (!kind ? ' on' : '')} onClick={() => setKind('')}>
            Wszystko ({all.length})
          </button>
          {kinds.map((k) => (
            <button key={k} className={'toggle' + (kind === k ? ' on' : '')} onClick={() => setKind(kind === k ? '' : k)}>
              {k}
            </button>
          ))}
        </div>
      </div>
      {!s.loading && !list.length && !s.outside && <Empty>{group === 'food' ? 'Brak lokali w tym obszarze.' : 'Brak ciekawych miejsc w tym obszarze.'}</Empty>}
      <ul className="list">
        {list.map(({ p, d }) => (
          <li key={p.id}>
            <button className="item" onClick={() => s.selectPoi(p.id)}>
              <span className={'dot g-' + p.group} />
              <div className="item-main">
                <strong>
                  {p.name} {visitedIds.has(p.id) && <span className="chip ok">odwiedzone</span>}
                </strong>
                <small>
                  {poiSubtitle(p)}
                  {origin ? ` · ${fmtKm(d)}` : ''}
                </small>
                {poiFee(p) && <small className="fee-t">{poiFee(p)}</small>}
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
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
      <button className="back" onClick={() => s.selectPoi(null)}>
        ← Lista
      </button>
      {info?.image && <img className="hero" src={info.image} alt="" loading="lazy" />}
      <h2>{p.name}</h2>
      <p className="muted">
        {poiSubtitle(p)}
        {origin ? ` · ${fmtKm(haversine(origin, [p.lat, p.lon]))} od startu` : ''}
      </p>
      <section className="box">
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
      <section className="box">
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
      <div className="actions">
        <button className={visited ? 'ok-btn' : 'primary'} onClick={toggleVisited}>
          {visited ? '✓ Odwiedzone (cofnij)' : 'Oznacz jako odwiedzone'}
        </button>
        <a className="btn" href={mapsLink(p.lat, p.lon)} target="_blank" rel="noreferrer">
          Prowadź ↗
        </a>
        {p.group === 'food' && (
          <button onClick={() => s.setFocus(p.lat, p.lon, 16)}>Pokaż na mapie</button>
        )}
        {p.group === 'sight' && (
          <button onClick={() => s.setStart({ lat: p.lat, lon: p.lon, label: p.name, kind: 'place' })}>Szukaj szlaków stąd</button>
        )}
      </div>
    </div>
  );
}

