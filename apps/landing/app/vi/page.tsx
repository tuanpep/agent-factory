import {
  LocalizedPage,
  localizedMetadata,
} from "../_components/localized-page";

export const generateMetadata = () => localizedMetadata("vi");

export default function Page() {
  return <LocalizedPage locale="vi" />;
}
