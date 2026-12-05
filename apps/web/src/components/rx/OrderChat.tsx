import { useEffect, useState } from "react";
import { useParams } from "wouter";
import { ID } from "appwrite";
import { account, databases, storage } from "@/lib/appwrite";
import { authSession } from "@/lib/auth-adapter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DB, type OrderMessageDoc } from "./rx-types";
import { getOrder, listOrderMessages, rxUsesAws, sendOrderMessage, watchOrderMessages } from "./rx-data";

const BUCKET = import.meta.env.VITE_APPWRITE_RX_BUCKET || "prescription-images";

export default function OrderChat() {
  const { order_id } = useParams<{ order_id: string }>();
  const [me, setMe] = useState("");
  const [role, setRole] = useState<"user" | "pharmacy">("user");
  const [rows, setRows] = useState<OrderMessageDoc[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!order_id) return;
    let unsub: (() => void) | undefined;
    (async () => {
      // Who I am, without assuming an Appwrite account exists: on AWS the session is Cognito, and the id the API
      // stamps on messages is that token's subject. A missing identity only costs the right-hand alignment.
      let myId = "";
      if (rxUsesAws()) {
        myId = authSession.cognitoUser()?.id || "";
      } else {
        try { myId = (await account.get()).$id; } catch { myId = ""; }
      }
      setMe(myId);
      try {
        const order = await getOrder(order_id);
        if (rxUsesAws()) {
          // AWS: the server derives the caller's role from app.pharmacy_members (same rule it uses to accept messages).
          setRole(order.my_role === "pharmacy" ? "pharmacy" : "user");
        } else {
          setRole(order.pharmacy_id === myId ? "pharmacy" : "user");
          // also treat pharmacy owner match via pharmacies.owner_user_id
          try {
            const ph = await databases.getDocument(DB, "pharmacies", order.pharmacy_id);
            const owner = (ph as { owner_user_id?: string; user_id?: string }).owner_user_id
              || (ph as { user_id?: string }).user_id;
            if (owner && owner === myId) setRole("pharmacy");
          } catch {
            /* pharmacy doc optional */
          }
        }
      } catch {
        setRole("user");
      }
      setRows(await listOrderMessages(order_id));
      unsub = watchOrderMessages(order_id, (doc) => {
        setRows((cur) => (cur.some((r) => r.$id === doc.$id) ? cur : [...cur, doc]));
      });
    })().catch((e) => setError(String(e.message || e)));
    return () => unsub?.();
  }, [order_id]);

  async function send(file?: File) {
    if (!order_id || (!text.trim() && !file)) return;
    setError(null);
    try {
      let attachments = "[]";
      if (file && rxUsesAws()) {
        // Chat attachments live in Appwrite Storage until Storage moves to S3 (separate PR).
        throw new Error("Attachments are not available on this backend yet / المرفقات غير متاحة على هذا الخادم حاليًا");
      }
      if (file) {
        const up = await storage.createFile(BUCKET, ID.unique(), file);
        attachments = JSON.stringify([up.$id]);
      }
      // Server-side: the message is shared with the patient and the pharmacy
      // team only; sender and role are derived from the verified session.
      const sent = await sendOrderMessage(order_id, text.trim(), JSON.parse(attachments));
      if (!sent.success) throw new Error(sent.error || "Message not sent");
      setText("");
      // Appwrite pushes the new row over realtime; AWS has no realtime, so reload the thread now.
      if (rxUsesAws()) setRows(await listOrderMessages(order_id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <section className="mx-auto flex h-[80vh] max-w-lg flex-col px-4 py-4">
      <h1 className="mb-2 text-lg font-semibold">Order chat</h1>
      <p className="mb-2 text-xs text-muted-foreground">Signed in as {role}</p>
      {error ? <p className="mb-2 text-sm text-red-600">{error}</p> : null}
      <div className="flex-1 space-y-2 overflow-y-auto">
        {rows.map((m) => (
          <div
            key={m.$id}
            className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${
              m.sender_id === me ? "ml-auto bg-teal-700 text-white" : "bg-slate-100"
            }`}
          >
            <div className="text-[10px] opacity-70">{m.sender_role}</div>
            {m.message}
          </div>
        ))}
      </div>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message" />
        {rxUsesAws() ? null : (
          <label className="inline-flex cursor-pointer items-center rounded-md border px-2 text-xs">
            📎
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void send(f);
              }}
            />
          </label>
        )}
        <Button type="submit">Send</Button>
      </form>
    </section>
  );
}

