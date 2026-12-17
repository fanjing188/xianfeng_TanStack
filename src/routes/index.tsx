import { createFileRoute, redirect } from '@tanstack/react-router';
import { capabilities } from '@/product/capabilities';
import { faqScripts } from '@/product/faq';
import { landingFaq } from '@/product/landing-faq';
import { publicLinks } from '@/product/public-links';
import { publicTools } from '@/product/tools';

import { envConfigs } from '@/config';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Blog } from '@/blocks/blog';
import { CTA } from '@/blocks/cta';
import { FAQ } from '@/blocks/faq';
import { Features } from '@/blocks/features';
import { Footer } from '@/blocks/footer';
import { Header } from '@/blocks/header';
import { Hero } from '@/blocks/hero';
import { Pricing } from '@/blocks/pricing';
import { SupportWidget } from '@/blocks/support-widget';
import { ToolDirectory } from '@/blocks/tool-directory';
import { getBlogPostsFn } from '@/content/posts/server';

/**
 * Default landing page — demo content. Rewrite this file (and the blocks in
 * src/blocks/) for your project. The primitives in src/components/ stay.
 * See /quick-start or /clone-website to automate the rewrite.
 */
function HomePage() {
  const { posts } = Route.useLoaderData();
  if (!capabilities.legacy) return <ToolDirectory />;

  return (
    <div className="bg-background text-foreground flex min-h-screen flex-col">
      <Header />
      <main>
        <Hero />
        <Features />
        <Pricing />
        <FAQ />
        <Blog posts={posts} />
        <CTA />
      </main>
      <Footer />
      <SupportWidget />
    </div>
  );
}

export const Route = createFileRoute('/')({
  loader: async () => {
    const locale = getLocale();
    if (!capabilities.legacy) {
      if (publicTools.length === 1) throw redirect({ to: publicTools[0].path });
      return { locale, posts: [] };
    }
    const posts = await getBlogPostsFn({ data: { locale, limit: 3 } });
    return { locale, posts };
  },
  head: ({ loaderData }) => {
    const locale = loaderData?.locale ?? 'en';
    return {
      meta: [
        {
          name: 'description',
          content: capabilities.legacy
            ? m['landing.hero.subheadline']({}, { locale: locale as any })
            : envConfigs.app_description,
        },
      ],
      links: publicLinks('/', locale),
      scripts: capabilities.legacy ? faqScripts(landingFaq(locale)) : [],
    };
  },
  component: HomePage,
});
