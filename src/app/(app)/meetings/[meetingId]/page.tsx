import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { MeetingDetail } from "@/modules/meetings/components/meeting-detail";
import { getMeetingDetail, listMeetingFormOptions } from "@/modules/meetings/queries";

export default async function MeetingPage({ params, searchParams }: { params: Promise<{ meetingId: string }>; searchParams: Promise<{ decision?: string }> }) {
  const viewer = await requireUser();
  const [{ meetingId }, { decision }] = await Promise.all([params, searchParams]);
  // Meetings the viewer is not on the access list of answer 404, like missing ones.
  const detail = getMeetingDetail(viewer, meetingId);
  if (!detail) notFound();
  const decisionKey = detail.approvedProtocol?.content.decisions.some((item) => item.key === decision) ? decision : undefined;
  return <MeetingDetail detail={detail} options={listMeetingFormOptions()} viewerId={viewer.id} decisionKey={decisionKey} />;
}
