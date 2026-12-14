import { api } from "./lib";
import { phoneIdentity } from "../shared/customer-phone";

// Keep the reference across receipts and Sales history. Browser isolation can
// sever it on a cross-origin navigation, in which case closed becomes true.
let whatsappTab: Window | null = null;
let preparing = false;

export async function shareInvoice(id: string) {
  if (preparing) throw Error("Please wait for the current invoice to open.");
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  let tab: Window | null = null;
  let fresh = false;
  preparing = true;
  try {
    // Reserve a tab during the click, before awaiting the signed invoice link.
    if (!mobile) {
      tab = whatsappTab && !whatsappTab.closed
        ? whatsappTab
        : window.open("", "StitchBillWhatsApp");
      if (!tab) throw Error("Allow pop-ups for StitchBill and click Share again.");
      whatsappTab = tab;
      try {
        if (tab.location.href === "about:blank") {
          fresh = true;
          // Keep the opener relationship so the browser permits a second
          // navigation. Only the fixed WhatsApp origin is used below.
          tab.document.title = "Preparing invoice";
          tab.document.body.textContent = "Opening WhatsApp…";
        }
      } catch {
        // The existing WhatsApp page belongs to a different origin.
      }
    }
    const result = await api("invoice/" + id + "/share", {});
    const link = new URL(result.whatsapp);
    const text = link.searchParams.get("text");
    if (link.origin !== "https://wa.me" || !text)
      throw Error("Could not prepare the invoice for WhatsApp.");
    const raw = link.pathname.slice(1);
    const phone = phoneIdentity(raw) ?? "";
    const target = new URL(mobile ? "https://wa.me/" + phone : "https://web.whatsapp.com/send");
    if (!mobile && phone) target.searchParams.set("phone", phone);
    target.searchParams.set("text", text);
    if (mobile) {
      window.location.assign(target.href);
      return;
    }
    if (!tab || tab.closed) throw Error("WhatsApp was closed. Click Share again.");
    tab.location.replace(target.href);
    fresh = false;
    tab.focus();
  } catch (e) {
    if (fresh && tab && !tab.closed) tab.close();
    throw e;
  } finally {
    preparing = false;
  }
}
