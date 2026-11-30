import { Bell, CheckCheck, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { NotificationItem } from "../lib/types";
import { UiBadge } from "../components/UiBadge";

export function NotificationsPage({ initialItems = [], accountMode = false }: { initialItems?: NotificationItem[]; accountMode?: boolean }) {
  const [items, setItems] = useState<NotificationItem[]>(initialItems);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (!accountMode || initialItems.length > 0) return;
    let mounted = true;
    void api.notifications().then((rows) => {
      if (mounted) setItems(rows);
    }).catch(() => {
      if (mounted) setMessage("Couldn’t load notifications. Reopen the inbox to try again.");
    });
    return () => { mounted = false; };
  }, [accountMode, initialItems.length]);
  async function testPush() {
    setSending(true);
    setMessage("");
    try {
      const created = await api.createNotification("Test notification", "This is a test from your HeshIoT workspace.");
      setItems((current) => [created, ...current]);
      setMessage("Test added to your inbox.");
    } catch {
      setMessage("Couldn’t create the test notification. Try again.");
    } finally {
      setSending(false);
    }
  }
  async function markRead(item: NotificationItem) {
    try {
      const updated = accountMode ? await api.markNotificationRead(item.id) : { ...item, read: true };
      setItems((current) => current.map((entry) => entry.id === item.id ? updated : entry));
    } catch {
      setMessage("Couldn’t mark this notification as read. Try again.");
    }
  }
  return (
    <section className="panel notification-inbox">
      <div className="panel-title">
        <Bell size={18} />
        <div><h2>Inbox</h2><p>{items.filter((item) => !item.read).length} unread</p></div>
        {accountMode && <button type="button" onClick={testPush} disabled={sending}><Send size={16} />{sending ? "Creating…" : "Create test notification"}</button>}
      </div>
      {message && <p role="status">{message}</p>}
      {items.length === 0 ? (
        <div className="empty-state">
          <div>
            <strong>No notifications yet</strong>
            <p>Push events, threshold alerts and manual tests will appear here with readable timestamps.</p>
          </div>
        </div>
      ) : items.map((item) => (
        <article className={`hesh-record notification ${item.read ? "read" : "unread"}`} key={item.id}>
          <div className="notification-head">
            <strong>{item.title}</strong>
            <UiBadge tone={item.read ? undefined : "unread"}>{item.read ? "Read" : "Unread"}</UiBadge>
          </div>
          <p>{item.body}</p>
          <div className="notification-footer">
            <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>
            {!item.read && (
              <button type="button" onClick={() => void markRead(item)} aria-label={`Mark ${item.title} as read`}>
                <CheckCheck size={15} />Mark read
              </button>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
