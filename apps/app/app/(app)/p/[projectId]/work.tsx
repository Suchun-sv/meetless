/** 工作台 as a page (phones; wide screens show it as the side pane, ⌘J). */
import { useLocalSearchParams } from 'expo-router';
import { WorkbenchPane } from '@/features/workbench/WorkbenchPane';

export default function WorkRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return <WorkbenchPane key={String(projectId)} projectId={String(projectId)} />;
}
