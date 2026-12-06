import { audienceRoutes } from "@/lib/docs/routes";

const routes = audienceRoutes("developers");

export const revalidate = 60;
export const generateStaticParams = routes.generateStaticParams;
export const generateMetadata = routes.pageMetadata;
export default routes.Page;
