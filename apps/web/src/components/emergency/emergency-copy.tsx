import { Fragment } from "react";

type EmergencyCopyProps = {
  text: string;
};

/** Link the ambulance number when it appears inside emergency-page copy. */
export default function EmergencyCopy({ text }: EmergencyCopyProps) {
  return (
    <>
      {text.split(/(123)/g).map((part, index) =>
        part === "123" ? (
          <a
            key={index}
            href="tel:123"
            className="font-semibold text-inherit underline decoration-dotted underline-offset-2"
          >
            123
          </a>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}
