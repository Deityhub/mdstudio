// React state for Google Drive connection status.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { connectUrl, gdriveApi, type GDriveStatus } from "./api";

export function useGDrive() {
  const [status, setStatus] = useState<GDriveStatus | null>(null);
  useEffect(() => {
    let mounted = true;
    gdriveApi
      .status()
      .then((s) => {
        if (mounted) setStatus(s);
      })
      .catch(() => {
        if (mounted) setStatus(null);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const connected = status?.available === true && status?.connected === true;

  const connect = async () => {
    window.location.href = connectUrl();
  };

  const disconnect = async () => {
    try {
      await gdriveApi.disconnect();
      setStatus({ ...(status ?? { available: false }), connected: false });
      toast.success("Google Drive disconnected");
    } catch {
      toast.error("Couldn't disconnect Google Drive");
    }
  };

  return { status, connected, connect, disconnect };
}
