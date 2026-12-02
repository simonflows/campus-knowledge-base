import { storageUnavailableMessage } from "@/lib/runtime-storage-policy";
import { StatusPage } from "./status-page";

export function StorageUnavailable({ title }: { title: string }) {
  return (
    <StatusPage code="503" title={title} description={storageUnavailableMessage} />
  );
}
