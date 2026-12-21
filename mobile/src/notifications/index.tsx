import { useEffect } from 'react'
import type { User } from '../api'
import { Bar, IconBtn } from '../kit'
import { Empty, ErrorBox, Spinner } from '../ui'
import { when } from '../approvals/model'
import { markAllRead, syncNotificationsNow, useNotifications, useUnreadCount } from './service'
import './notifications.css'

export default function Notifications({ user, onOpen }: { user: User; onOpen?: (target: 'approvals' | 'followups') => void }) {
  const s = useNotifications()
  const unread = useUnreadCount()
  useEffect(() => { void syncNotificationsNow() }, [user.id])

  const fuToday = s.followups.today.length
  const fuOver = s.followups.overdue.length
  const first = s.syncedAt === null

  return (
    <>
      <Bar
        title="Notifications"
        right={<>
          {unread > 0 && <button className="nt-mark" onClick={markAllRead}>Mark all read</button>}
          <IconBtn icon="refresh" label="Refresh" onClick={() => void syncNotificationsNow()} />
        </>}
      />
      <div className="nt-wrap">
        {s.error && <ErrorBox text={s.error} retry={() => void syncNotificationsNow()} />}

        {s.approvals > 0 && (
          <button className="nt-card" onClick={() => onOpen?.('approvals')} disabled={!onOpen}>
            <span className="nt-num">{s.approvals}</span>
            <span className="nt-ct">Waiting for your approval</span>
          </button>
        )}
        {fuToday + fuOver > 0 && (
          <button className="nt-card" onClick={() => onOpen?.('followups')} disabled={!onOpen}>
            <span className="nt-num">{fuToday + fuOver}</span>
            <span className="nt-ct">
              Follow-ups
              <small>{[fuToday ? `${fuToday} due today` : '', fuOver ? `${fuOver} overdue` : ''].filter(Boolean).join(' · ')}</small>
            </span>
            {fuOver > 0 && <span className="nt-over">{fuOver}</span>}
          </button>
        )}

        {first && s.loading && !s.items.length ? <Spinner /> : s.items.length === 0 ? (!s.error && <Empty text="No notifications" />) : (
          <div className="nt-list">
            {s.items.map((i) => {
              const isNew = i.ms > s.lastSeen
              return (
                <div key={i.key} className={`nt-item${isNew ? ' new' : ''}`}>
                  <span className="nt-dot" aria-label={isNew ? 'Unread' : undefined} />
                  <div className="nt-body">
                    <div className="nt-title">{i.title}</div>
                    <div className="nt-sub">{i.subject}</div>
                    <div className="nt-time">{when(i.at)}</div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </>
  )
}
