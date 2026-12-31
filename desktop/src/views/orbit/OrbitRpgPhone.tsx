import { useMemo, useState } from 'react'
import type { OrbitRpgState } from '../../../shared/orbit'
import { cloneRpgState } from '../../../shared/rpg'

type PhoneTab = 'messages' | 'feed' | 'contacts'

export function OrbitRpgPhone({
  state,
  personaName,
  onClose,
  onUpdateState,
  onSendStoryText,
  onPostStoryFeed,
}: {
  state: OrbitRpgState
  personaName: string
  onClose: () => void
  onUpdateState: (next: OrbitRpgState) => void
  onSendStoryText: (contactName: string, text: string) => void
  onPostStoryFeed: (text: string) => void
}) {
  const [tab, setTab] = useState<PhoneTab>('messages')
  const [activeContact, setActiveContact] = useState<string | null>(null)
  const [smsDraft, setSmsDraft] = useState('')
  const [postDraft, setPostDraft] = useState('')
  const [newContactName, setNewContactName] = useState('')

  const threads = useMemo(() => {
    const map = new Map<string, typeof state.phone.messages>()
    for (const c of state.phone.contacts) {
      map.set(c.name, [])
    }
    for (const msg of state.phone.messages) {
      const peer = msg.from.toLowerCase() === personaName.toLowerCase() ? msg.to : msg.from
      const key = Array.from(map.keys()).find((k) => k.toLowerCase() === peer.toLowerCase()) || peer
      const list = map.get(key) || []
      list.push(msg)
      map.set(key, list)
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length)
  }, [state.phone.contacts, state.phone.messages, personaName])

  const mutate = (fn: (draft: OrbitRpgState) => void) => {
    const next = cloneRpgState(state)
    fn(next)
    onUpdateState(next)
  }

  const activeThread = activeContact ? (threads.find(([k]) => k === activeContact)?.[1] ?? []) : []

  const handleSendSms = (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeContact || !smsDraft.trim()) return
    const text = smsDraft.trim()
    setSmsDraft('')
    mutate((d) => {
      d.phone.messages.push({
        id: `sms_${Date.now().toString(36)}`,
        from: personaName,
        to: activeContact,
        text,
        clock: d.scene.clock,
        read: true,
      })
      d.phone.unreadCount = 0
    })
    onSendStoryText(activeContact, text)
  }

  const handlePublishPost = (e: React.FormEvent) => {
    e.preventDefault()
    if (!postDraft.trim()) return
    const text = postDraft.trim()
    setPostDraft('')
    const handle = `@${personaName.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'user'}`
    mutate((d) => {
      d.phone.posts.unshift({
        id: `post_${Date.now().toString(36)}`,
        author: personaName,
        handle,
        text,
        clock: d.scene.clock,
        likes: 1,
        liked: true,
        replies: [],
      })
    })
    onPostStoryFeed(text)
  }

  return (
    <aside className="orbit-rpg-phone" role="dialog" aria-label="In-Story Phone">
      {/* Matte Obsidian Status Bar synced to story clock */}
      <div className="orbit-rpg-phone-status">
        <span>{state.scene.clock}</span>
        <span className="orbit-rpg-phone-notch" aria-hidden="true" />
        <button type="button" className="orbit-rpg-x" onClick={onClose} aria-label="Close phone">
          ×
        </button>
      </div>

      {/* Screen Body */}
      <div className="orbit-rpg-phone-screen">
        {tab === 'messages' && (
          activeContact ? (
            <div className="orbit-rpg-phone-thread">
              <div className="orbit-rpg-phone-subhead">
                <button type="button" className="ghostbtn mono" onClick={() => setActiveContact(null)}>
                  ← Back
                </button>
                <b>{activeContact}</b>
                <span />
              </div>
              <div className="orbit-rpg-sms-list">
                {activeThread.length === 0 ? (
                  <p className="orbit-rpg-caption" style={{ textAlign: 'center', marginTop: 24 }}>
                    Send a text to {activeContact}. Characters remember phone texts in-story.
                  </p>
                ) : (
                  activeThread.map((msg) => {
                    const mine = msg.from.toLowerCase() === personaName.toLowerCase()
                    return (
                      <div key={msg.id} className={`orbit-rpg-sms${mine ? ' mine' : ''}`}>
                        <p>{msg.text}</p>
                        <small>{msg.clock}</small>
                      </div>
                    )
                  })
                )}
              </div>
              <form className="orbit-rpg-phone-compose" onSubmit={handleSendSms}>
                <input
                  className="orbit-input orbit-rpg-compact-input grow"
                  placeholder={`Text ${activeContact}…`}
                  value={smsDraft}
                  onChange={(e) => setSmsDraft(e.target.value)}
                />
                <button type="submit" className="btn small">Send</button>
              </form>
            </div>
          ) : (
            <div className="orbit-rpg-phone-list">
              <div className="orbit-rpg-kicker" style={{ padding: '4px 2px 6px' }}>MESSAGES</div>
              {threads.length === 0 ? (
                <p className="orbit-rpg-caption">No threads yet. Add a contact or wait for characters to text.</p>
              ) : (
                threads.map(([peer, list]) => {
                  const last = list[list.length - 1]
                  return (
                    <button
                      key={peer}
                      type="button"
                      className="orbit-rpg-thread-row"
                      onClick={() => {
                        setActiveContact(peer)
                        mutate((d) => {
                          d.phone.messages.forEach((m) => { if (m.from === peer) m.read = true })
                          d.phone.unreadCount = d.phone.messages.filter((m) => !m.read).length
                        })
                      }}
                    >
                      <div className="orbit-rpg-thread-top">
                        <b>{peer}</b>
                        <small>{last?.clock || ''}</small>
                      </div>
                      <span>{last ? last.text : 'Tap to message…'}</span>
                    </button>
                  )
                })
              )}
            </div>
          )
        )}

        {tab === 'feed' && (
          <div className="orbit-rpg-phone-list">
            <div className="orbit-rpg-kicker" style={{ padding: '4px 2px 6px' }}>PULSE TIMELINE</div>
            <form className="orbit-rpg-add-row" style={{ marginBottom: 8 }} onSubmit={handlePublishPost}>
              <input
                className="orbit-input orbit-rpg-compact-input grow"
                placeholder="Post to timeline (characters may react)…"
                value={postDraft}
                onChange={(e) => setPostDraft(e.target.value)}
              />
              <button type="submit" className="btn small">Post</button>
            </form>
            {state.phone.posts.length === 0 ? (
              <p className="orbit-rpg-caption">In-world posts &amp; reactions appear here as story drama unfolds.</p>
            ) : (
              state.phone.posts.map((post) => (
                <div key={post.id} className="orbit-rpg-post">
                  <div className="orbit-rpg-thread-top">
                    <b>{post.author} <small className="orbit-rpg-mono-dim">{post.handle}</small></b>
                    <small>{post.clock}</small>
                  </div>
                  <p>{post.text}</p>
                  <button
                    type="button"
                    className={`ghostbtn mono${post.liked ? ' on' : ''}`}
                    onClick={() => mutate((d) => {
                      const p = d.phone.posts.find((x) => x.id === post.id)
                      if (p) {
                        p.liked = !p.liked
                        p.likes += p.liked ? 1 : -1
                      }
                    })}
                  >
                    {post.liked ? '♥' : '♡'} {post.likes}
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'contacts' && (
          <div className="orbit-rpg-phone-list">
            <div className="orbit-rpg-kicker" style={{ padding: '4px 2px 6px' }}>CONTACTS</div>
            <form
              className="orbit-rpg-add-row"
              style={{ marginBottom: 8 }}
              onSubmit={(e) => {
                e.preventDefault()
                const name = newContactName.trim()
                if (!name) return
                mutate((d) => {
                  if (!d.phone.contacts.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
                    d.phone.contacts.push({ name, number: `555-01${Math.floor(10 + Math.random() * 89)}` })
                  }
                })
                setNewContactName('')
              }}
            >
              <input
                className="orbit-input orbit-rpg-compact-input grow"
                placeholder="Add contact name…"
                value={newContactName}
                onChange={(e) => setNewContactName(e.target.value)}
              />
              <button type="submit" className="btn small quiet">Add</button>
            </form>
            {state.phone.contacts.map((c) => (
              <div key={c.name} className="orbit-rpg-contact-row">
                <div>
                  <b>{c.name}</b>
                  <small>{c.number}</small>
                </div>
                <button
                  type="button"
                  className="ghostbtn mono"
                  onClick={() => {
                    setActiveContact(c.name)
                    setTab('messages')
                  }}
                >
                  Text
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3-Tab Bottom Dock */}
      <nav className="orbit-rpg-phone-nav">
        {(['messages', 'feed', 'contacts'] as PhoneTab[]).map((t) => (
          <button
            key={t}
            type="button"
            className={tab === t ? 'on' : ''}
            onClick={() => {
              setTab(t)
              if (t !== 'messages') setActiveContact(null)
            }}
          >
            {t === 'messages' ? 'Messages' : t === 'feed' ? 'Feed' : 'Contacts'}
          </button>
        ))}
      </nav>
    </aside>
  )
}
