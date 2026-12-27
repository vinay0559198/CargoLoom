import React from 'react'
import { useApp, MailRows, TaskRows, Timeline, More } from './shared'
export const ports = {
  Chennai:[80.27,13.08],Delhi:[77,28.6],Bengaluru:[77.6,13],Kolkata:[88.4,22.6],Hyderabad:[78.5,17.4],
  'New Delhi':[77,28.6],Visakhapatnam:[83.3,17.7],Kochi:[76.3,10],Pune:[73.8,18.5],Bangkok:[100.5,13.8],
  'Hong Kong':[114,22],Shenzhen:[114,22.5],Busan:[129,35],Qingdao:[120.4,36],Ningbo:[121.5,29.9],
  'Port Klang':[101.4,3],Doha:[51.5,25.3],'Jebel Ali':[55,25],Antwerp:[4,51],Chicago:[-87.6,41.9],Houston:[-95,30],
  Dallas:[-96.8,32.8],Atlanta:[-84.4,33.7],Toronto:[-79,44],Oakland:[-122.3,37.8],Miami:[-80,26],
  'San Francisco':[-122,37.8],Seattle:[-122,47.6],Melbourne:[145,-38],Durban:[31,-30],Nairobi:[36.8,-1.3],
  Istanbul:[29,41],Madrid:[-3.7,40.4],Barcelona:[2,41],Jakarta:[106.8,-6.2],Taipei:[121.6,25],

  'Los Angeles': [-118, 34],
  'New York': [-74, 41],
  Rotterdam: [4, 52],
  Shanghai: [121, 31],
  Singapore: [104, 1],
  Mumbai: [73, 19],
  Hamburg: [10, 54],
  Dubai: [55, 25],
  Milan: [9, 45],
  Seoul: [127, 37],
  Frankfurt: [9, 50],
  Sydney: [151, -34],
  Santos: [-46, -24],
  Colombo: [80, 7],
  Vancouver: [-123, 49],
  Tokyo: [140, 36],
  Tallinn: [25, 59],
  Warsaw: [21, 52],
  London: [0, 51],
  Berlin: [13, 52],
  Paris: [2, 49],
  Oslo: [11, 60],
  Vienna: [16, 48],
  Stockholm: [18, 59],
  Riga: [24, 57],
}
function World({ active }) {
  const { show } = useApp()
  const proj = ([lon, lat]) => [360 + lon * 2, 169 - lat * 2]
  const visible = active.filter(
    (s) =>
      Object.hasOwn(ports, s.origin) &&
      Object.hasOwn(ports, s.destination) &&
      s.origin !== s.destination,
  )
  return (
    <svg viewBox="0 0 720 292" className="world" aria-label="Selected active shipment routes">
      <image href="/land.svg" width="720" height="292" />
      {visible.slice(0, 8).map((s, i) => {
        const [x, y] = proj(ports[s.origin]),
          [a, b] = proj(ports[s.destination])
        const col = s.status === 'Delayed' ? '#f27343' : '#387bfa'
        const arc = Math.min(125, Math.abs(x - a) * 0.32)
        return (
          <g key={s.id} onClick={() => show('ship', s.id)}>
            <title>{s.reference + ' · ' + s.origin + ' → ' + s.destination}</title>
            <path
              d={`M${x},${y} Q${(x + a) / 2},${Math.max(-60, Math.min(y, b) - arc)} ${a},${b}`}
              fill="none"
              stroke={col}
              strokeWidth="2.6"
              opacity=".76"
              strokeDasharray={i % 3 === 2 ? '6 5' : 'none'}
            />
            {[
              [x, y],
              [a, b],
            ].map(([cx, cy], k) => (
              <g key={k}>
                <circle cx={cx} cy={cy} r="13" fill={col} opacity=".16" />
                <circle cx={cx} cy={cy} r="6.5" fill={col} stroke="white" strokeWidth="2.5" />
              </g>
            ))}
          </g>
        )
      })}
    </svg>
  )
}
export default function Dashboard() {
  const { d, go } = useApp()
  const active = d.shipments.filter((s) => s.status !== 'Delivered')
  const open = d.tasks.filter((t) => t.status === 'OPEN')
  return (
    <>
      <div className="overview">
        <section className="card recent">
          <header>
            <h2>Recent emails</h2>
            <More page="inbox" label="View inbox" />
          </header>
          <MailRows compact rows={d.emails.filter((m) => m.direction === 'IN').slice(0, 5)} />
        </section>
        <section className="card mapcard">
          <header>
            <h2>Shipment overview</h2>
            <More page="ships" />
          </header>
          <div className="active-count">
            <strong>{active.length}</strong> active shipments
          </div>
          <div className="maparea">
            <World active={active} />
          </div>
          <div className="statuses">
            {['In transit', 'Booked', 'Customs', 'Delayed'].map((s, i) => (
              <button key={s} onClick={() => go('ships', s)}>
                <span>
                  <i className={'dot d' + i} />
                  {s}
                </span>
                <strong>{active.filter((a) => a.status === s).length}</strong>
              </button>
            ))}
          </div>
        </section>
        <section className="card">
          <header>
            <h2>Upcoming tasks</h2>
            <More page="tasks" />
          </header>
          <TaskRows compact rows={open.slice(0, 4)} />
        </section>
        <section className="card">
          <header>
            <h2>Recent activity</h2>
            <More page="activity" />
          </header>
          <Timeline rows={d.history.slice(0, 4)} />
        </section>
      </div>
    </>
  )
}
