import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ChooseCloudDrafts } from "@/components/studio/CloudDialogs";
import { ManageImages } from "@/components/studio/ManageImages";
import { useAccount } from "@/lib/account/store";
import { type GithubStatus, connectUrl, githubApi } from "@/lib/github/api";
import { type GDriveStatus, connectUrl as gdriveConnectUrl, gdriveApi } from "@/lib/gdrive/api";
import { useCloud } from "@/lib/sync/hooks";
import { Card } from "@/components/site/AppShell";
import { SettingsRow } from "./SettingsRow";

/** What the account reaches beyond this device: cloud drafts, hosted images, GitHub. */
export function ConnectionsSection({ userId }: { userId: string }) {
  const account = useAccount();
  const cloud = useCloud();
  const [picker, setPicker] = useState(false);
  const [images, setImages] = useState(false);
  const [github, setGithub] = useState<GithubStatus | null>(null);
  const [gdrive, setGdrive] = useState<GDriveStatus | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [gdriveDisconnecting, setGdriveDisconnecting] = useState(false);
  useEffect(() => {
    if (account.githubPublish) githubApi.status().then(setGithub, () => setGithub(null));
  }, [account.githubPublish]);
  useEffect(() => {
    if (account.googleDrive) gdriveApi.status().then(setGdrive, () => setGdrive(null));
  }, [account.googleDrive]);

  return (
    <section aria-label="Connections">
      <Card>
        <SettingsRow
          title="Cloud drafts"
          description={`${cloud.linked.size} of ${cloud.limit} drafts are kept in your account and synced between devices.`}
        >
          <Button variant="outline" size="sm" onClick={() => setPicker(true)}>
            Choose drafts
          </Button>
        </SettingsRow>
        {account.images && (
          <SettingsRow title="Hosted images" description="The images you uploaded to this server.">
            <Button variant="outline" size="sm" onClick={() => setImages(true)}>
              Manage images
            </Button>
          </SettingsRow>
        )}
        {account.githubPublish && (
          <SettingsRow
            title="GitHub publishing"
            description={
              github?.connected
                ? `Connected as ${github.login}${github.private ? " (private repositories allowed)" : ""}.`
                : "Connect to publish a draft as a commit, pull request or gist."
            }
          >
            {github?.connected ? (
              <Button
                variant="outline"
                size="sm"
                loading={disconnecting}
                onClick={async () => {
                  setDisconnecting(true);
                  try {
                    await githubApi.disconnect();
                    setGithub({ ...github, connected: false });
                    toast.success("GitHub disconnected");
                  } catch {
                    toast.error("Couldn't disconnect GitHub");
                  } finally {
                    setDisconnecting(false);
                  }
                }}
              >
                Disconnect
              </Button>
            ) : (
              github?.available && (
                <Button asChild variant="outline" size="sm">
                  <a href={connectUrl(false)}>Connect</a>
                </Button>
              )
            )}
          </SettingsRow>
        )}
        {account.googleDrive && (
          <SettingsRow
            title="Google Drive"
            description={
              gdrive?.connected
                ? `Connected as ${gdrive.email}.`
                : "Connect to import from and save drafts to Google Drive."
            }
          >
            {gdrive?.connected ? (
              <Button
                variant="outline"
                size="sm"
                loading={gdriveDisconnecting}
                onClick={async () => {
                  setGdriveDisconnecting(true);
                  try {
                    await gdriveApi.disconnect();
                    setGdrive({ ...gdrive, connected: false });
                    toast.success("Google Drive disconnected");
                  } catch {
                    toast.error("Couldn't disconnect Google Drive");
                  } finally {
                    setGdriveDisconnecting(false);
                  }
                }}
              >
                Disconnect
              </Button>
            ) : (
              gdrive?.available && (
                <Button asChild variant="outline" size="sm">
                  <a href={gdriveConnectUrl()}>Connect</a>
                </Button>
              )
            )}
          </SettingsRow>
        )}
      </Card>
      <ChooseCloudDrafts userId={userId} open={picker} onOpenChange={setPicker} />
      <ManageImages open={images} onOpenChange={setImages} />
    </section>
  );
}
