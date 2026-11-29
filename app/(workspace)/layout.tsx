import { Workspace } from "../components/workspace";
import { WorkspaceProvider } from "../stores/workspace-provider";

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return <WorkspaceProvider><Workspace>{children}</Workspace></WorkspaceProvider>;
}
