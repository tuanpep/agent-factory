import {
  LocalizedPage,
  localizedMetadata,
} from "../_components/localized-page";

export const generateMetadata = () => localizedMetadata("en");

export default function Page() {
  return <LocalizedPage locale="en" />;
}
