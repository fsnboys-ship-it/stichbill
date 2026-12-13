// The portal has its own document and host-only session, separate from the retail app.
import "./portal.css";
import { useEffect } from "react";

export function Admin() {
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const destination = local || location.hostname === "admin.stichbill.com"
    ? "/api/admin/portal"
    : "https://admin.stichbill.com/";
  useEffect(() => { location.replace(destination); }, [destination]);
  return <a href={destination}>Open Super Admin</a>;
}
