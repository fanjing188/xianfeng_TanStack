import { landingFaq } from '@/product/landing-faq';

import { m } from '@/paraglide/messages.js';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';

export function FAQ() {
  return (
    <section
      data-clarity-unmask="true"
      id="faq"
      className="px-4 py-24 sm:py-32"
    >
      <div className="mx-auto max-w-3xl">
        <div className="mb-16 text-center">
          <h2 className="font-serif text-4xl font-medium tracking-tight sm:text-5xl">
            {m['landing.faq.title']()}
          </h2>
          <p className="text-muted-foreground mt-5">
            {m['landing.faq.description']()}
          </p>
        </div>
        <Accordion className="w-full">
          {landingFaq().map(({ question, answer }) => (
            <AccordionItem key={question} value={question}>
              <AccordionTrigger className="cursor-pointer py-6 text-left text-base font-medium hover:no-underline">
                {question}
              </AccordionTrigger>
              <AccordionContent
                keepMounted
                className="text-muted-foreground pb-6 leading-relaxed"
              >
                {answer}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
}
