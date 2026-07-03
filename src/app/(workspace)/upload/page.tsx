import { redirect } from "next/navigation";

export default function UploadRedirectPage(): never {
  redirect("/dashboard/documents");
}
