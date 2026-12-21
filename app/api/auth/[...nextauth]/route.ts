import { handlers } from "@/auth"
import { withNoStore } from "@/lib/api/no-store"
export const GET = withNoStore(handlers.GET)
export const { POST } = handlers
