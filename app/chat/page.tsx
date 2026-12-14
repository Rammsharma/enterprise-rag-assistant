import { Nav } from "@/components/Nav";
import { requireUser } from "@/lib/require-user";
import ChatClient from "./ChatClient";

export default async function ChatPage() {
  await requireUser();
  return (
    <div className="flex h-screen flex-col">
      <Nav active="/chat" />
      <ChatClient />
    </div>
  );
}
