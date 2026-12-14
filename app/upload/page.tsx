import { Nav } from "@/components/Nav";
import { requireUser } from "@/lib/require-user";
import UploadClient from "./UploadClient";

export default async function UploadPage() {
  await requireUser();
  return (
    <>
      <Nav active="/upload" />
      <UploadClient />
    </>
  );
}
