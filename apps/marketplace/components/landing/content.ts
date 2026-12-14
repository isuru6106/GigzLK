import { CalendarDays, Coffee, ShoppingBag, FileText, PenTool, Wrench } from 'lucide-react';
export const categories = [
  { title: 'Events', description: 'Help make the occasion happen.', icon: CalendarDays },
  { title: 'Hospitality', description: 'Bring a little warmth to the day.', icon: Coffee },
  { title: 'Retail', description: 'Be part of the everyday bustle.', icon: ShoppingBag },
  { title: 'Office support', description: 'Keep the small details moving.', icon: FileText },
  { title: 'Design & creative', description: 'Make room for a fresh perspective.', icon: PenTool },
  { title: 'Technical services', description: 'Put practical skills to work.', icon: Wrench },
] as const;
export const creatives = [
  { title: 'Make things happen.', category: 'Event support', asset: 'events' },
  { title: 'A fresh perspective.', category: 'Creative work', asset: 'creative' },
  { title: 'Small details. Big help.', category: 'Office support', asset: 'office' },
  { title: 'Part of the local buzz.', category: 'Retail', asset: 'retail' },
  { title: 'Bring your good energy.', category: 'Hospitality', asset: 'hospitality' },
  { title: 'A practical kind of talent.', category: 'Technical services', asset: 'technical' },
  { title: 'Set the scene.', category: 'Event preparation', asset: 'stage' },
  { title: 'Something worth making.', category: 'Design', asset: 'design' },
  { title: 'Everyday possibilities.', category: 'Local services', asset: 'local' },
] as const;
export const faqs = [
  { question: 'What is GigZLK?', answer: 'GigZLK is a university project exploring part-time work in Sri Lanka, for workers seeking flexibility and publishers coordinating work.' },
  { question: 'How do I find part-time work?', answer: 'Open Find work to explore clearly labelled sample opportunities. Current discovery is a preview; live applications and account access are not enabled.' },
  { question: 'How do publishers post jobs?', answer: 'Post a job opens the publisher workspace preview. Live posting requires reviewed account access and permissions, which are not available in this public demo.' },
  { question: 'How are recommendations explained?', answer: 'The matching preview separates skills, experience, availability and location. Unknown information stays unknown. A score is not hiring probability, eligibility or permission to apply.' },
  { question: 'How are work and payment statuses tracked?', answer: 'Schedules, completion approval, release and external payout are separate states. The project includes status contracts and test integrations, but this demo does not execute live payments or guarantee payouts.' },
  { question: 'Is GigZLK currently available?', answer: 'You can explore this development preview and its sample content. Live accounts, hiring, payments and notifications remain unavailable until the required reviews and deployment are complete.' },
] as const;
