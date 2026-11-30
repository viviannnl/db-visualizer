import { redirect } from "next/navigation";
import { lessons } from "@/lib/course";

/** No landing page: the instrument opens on its first lesson. */
export default function Home() {
  redirect(`/lessons/${lessons[0].slug}`);
}
