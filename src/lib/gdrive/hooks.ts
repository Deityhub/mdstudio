// React state for Google Drive connection status and Picker integration.
//
// With drive.file scope, one auth flow exists:
//   1. Client-side initCodeClient → server exchanges code + seals tokens
//      Server mints fresh access tokens for the client-side Picker on demand.
//      Tokens are cached in sessionStorage with a 5-minute safety buffer.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useAccount } from "@/lib/account/store";
import { configurePicker, gdriveApi, type GDriveStatus } from "./api";
import {
  clearPickerToken,
  configure,
  getClientId,
  getPickerToken,
  openPicker,
  requestCode,
  setPickerToken,
  TOnPicked,
} from "./picker";

export function useGDrive() {
  const account = useAccount();
  const [status, setStatus] = useState<GDriveStatus | null>(null);
  const [pickerConfigured, setPickerConfigured] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    let mounted = true;
    void gdriveApi
      .status()
      .then((s) => {
        if (mounted) {
          setStatus(s);
          // Auto-configure the client-side Picker with the API key and client ID
          // returned by the server, so Picker buttons are enabled immediately.
          if (s.apiKey && s.clientId) {
            configure({ apiKey: s.apiKey, clientId: s.clientId });
            setPickerConfigured(true);
          }
        }
      })
      .catch(() => {
        if (mounted) setStatus(null);
      });
    return () => {
      mounted = false;
    };
  }, [account.user?.id, account.loaded]);

  const connected = status?.available === true && status?.connected === true;

  /** Connect Google Drive via initCodeClient (popup flow).
   *
   * Opens a Google consent popup, gets an authorization code, and sends it to
   * the server to exchange for sealed tokens bound to the user's account.
   */
  const connect = async () => {
    setConnecting(true);
    const id = getClientId();
    if (!id) {
      toast.error("Google Drive isn't configured on this server.");
      setConnecting(false);
      return;
    }
    try {
      const code = await requestCode(id);
      const { email, driveUserId } = await gdriveApi.connect(code);
      // Refresh status to reflect the new connection.
      const s = await gdriveApi.status();
      if (s.apiKey && s.clientId) {
        configure({ apiKey: s.apiKey, clientId: s.clientId });
        setPickerConfigured(true);
      }
      setStatus({ ...(status ?? { available: true }), connected: true, email, driveUserId });
      toast.success("Google Drive connected");
    } catch (err) {
      console.error("[DriveConnect] connect threw", err);
      toast.error("Couldn't connect Google Drive.");
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = async () => {
    setDisconnecting(true);
    try {
      await gdriveApi.disconnect();
      setStatus({ ...(status ?? { available: false }), connected: false });
      clearPickerToken();
      toast.success("Google Drive disconnected");
    } catch {
      toast.error("Couldn't disconnect Google Drive");
    } finally {
      setDisconnecting(false);
    }
  };

  /** Load connection status and configure the Picker (API key + client ID). */
  const setupPicker = async () => {
    if (pickerConfigured) {
      return;
    }
    try {
      const s = await configurePicker();
      if (s.apiKey && s.clientId) {
        setPickerConfigured(true);
      }
    } catch (err) {
      console.error("[DrivePicker] setupPicker threw", err);
      // Picker configuration is optional; Drive still works via server OAuth.
    }
  };

  /** Get a fresh access token for the Picker.
   *
   * Tries the cached sessionStorage token first (with 5-minute safety buffer).
   * If missing or expired, asks the server to mint a fresh one from the sealed
   * refresh token.
   */
  const getPickerAccessToken = async (): Promise<string | null> => {
    const cached = getPickerToken();
    if (cached) return cached;

    try {
      const { accessToken, expiresIn } = await gdriveApi.mintToken();
      if (accessToken) {
        setPickerToken(accessToken, expiresIn);
        return accessToken;
      }
    } catch {
      // Fall through to null
    }
    return null;
  };

  /** Open the Google Picker to select files and/or folders.
   *
   * Gets a fresh token from the server (or cache) and passes it to the Picker.
   * If `onPicked` is provided, it is called inside the picker callback when the
   * user picks files/folders, before the picker resolves.
   */
  const pick = async (
    options: {
      multiselect?: boolean;
      selectFolders?: boolean;
      mimeTypes?: string[];
    },
    onPicked?: ({ files, folders, token }: Partial<TOnPicked>) => Promise<void>,
  ) => {
    await setupPicker();

    const token = await getPickerAccessToken();
    if (!token) {
      toast.error("No Drive access token available. Reconnect Drive and try again.");
      return null;
    }

    return await openPicker(options, token, onPicked);
  };

  /** Clear the Picker access token from sessionStorage. */
  const clearPickerAccessToken = () => {
    clearPickerToken();
  };

  return {
    status,
    connected,
    connect,
    disconnect,
    disconnecting,
    connecting,
    pickerConfigured,
    setupPicker,
    pick,
    getPickerAccessToken,
    clearPickerAccessToken,
  };
}
