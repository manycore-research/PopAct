import type { ComponentProps } from 'react';
import { BookOpenIcon, MessageSquareQuoteIcon } from 'lucide-react';
import Markdown from 'markdown-to-jsx/react';
import type { SkillDocument } from '../shared/skills';
import { DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { useLanguage } from './language';
import './skill-details.css';

// Imported skill documents are read-only. Keep references selectable without loading their targets.
const markdownOptions = {
  forceBlock: true,
  forceWrapper: true,
  disableParsingRawHTML: true,
  overrides: {
    a: ({ children, href }: ComponentProps<'a'>) => <span>{children}{href && children !== href && <> ({href})</>}</span>,
    img: ({ alt, src }: ComponentProps<'img'>) => <span>{alt}{src && <> ({src})</>}</span>,
  },
};

export function SkillDetails({ skill }: { skill: SkillDocument }) {
  const { t } = useLanguage();
  return <DialogContent className="flex max-h-[min(85dvh,50rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[min(46rem,calc(100%-2rem))]">
    <header className="flex shrink-0 items-center gap-3 border-b py-4 pr-16 pl-5 sm:pl-7">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl border bg-muted/60">
        <BookOpenIcon aria-hidden="true" className="size-5" />
      </span>
      <div className="min-w-0">
        <p className="mb-1 text-xs font-medium text-muted-foreground">{t('skills.details')}</p>
        <DialogTitle className="text-lg leading-tight font-semibold tracking-tight wrap-anywhere">{skill.name}</DialogTitle>
      </div>
    </header>
    <div className="min-h-0 overflow-y-auto overscroll-contain px-5 py-5 select-text [scrollbar-width:thin] sm:px-7 sm:py-6">
      <DialogDescription className="leading-6 wrap-anywhere">{skill.description}</DialogDescription>
      <div className="my-5 rounded-xl border bg-muted/50 px-4 py-3">
        <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <MessageSquareQuoteIcon aria-hidden="true" className="size-4" />{t('skills.exampleHeading')}
        </p>
        <p className="mt-1.5 leading-6 whitespace-pre-line wrap-anywhere">{skill.example || t('skills.examplePrompt', { name: skill.name })}</p>
      </div>
      <Markdown className="skill-instructions" options={markdownOptions}>{skill.instructions}</Markdown>
    </div>
  </DialogContent>;
}
