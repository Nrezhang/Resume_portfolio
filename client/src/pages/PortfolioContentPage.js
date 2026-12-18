import React, { useLayoutEffect, useRef } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { Link, useParams } from 'react-router-dom';
import { FiArrowLeft, FiArrowUpRight } from 'react-icons/fi';
import { useContent } from '../content/ContentContext';
import { resolveLink } from '../content/assets';
import { highlightedProjects, ProjectThumbnail } from '../components/chat/PortfolioCards';
import SkillTags from '../components/common/SkillTags';
import ExperienceSection from '../components/sections/ExperienceSection';
import SkillsSection from '../components/sections/SkillsSection';
import ContactSection from '../components/sections/ContactSection';
import AboutIndex from '../components/sections/AboutIndex';
import EducationIndexPage from './EducationIndexPage';
import ProjectsIndexPage from './ProjectsIndexPage';
import { UtilityLinks } from './HomePage';

function ProjectView({ children, projectId, lastView }) {
  const view = useRef(null);
  const present = useIsPresent();
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const previous = lastView.current;
    lastView.current = projectId;
    if (previous === undefined || previous === projectId) return;
    const focusId = !projectId && previous ? `project-action-${previous}` : null;
    const target = (focusId && document.getElementById(focusId)) || view.current.querySelector('h1');
    if (!target) return;
    if (focusId && target.id === focusId) target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    else window.scrollTo({ top: 0, behavior: 'instant' });
    target.focus({ preventScroll: true });
  }, [projectId, lastView]);
  return <motion.div ref={view} inert={present ? undefined : ''} aria-hidden={present ? undefined : true}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    transition={{ duration: reduced ? 0 : 0.12 }}>
    {children}
  </motion.div>;
}

function ProjectViews() {
  const { content } = useContent();
  const { projectId } = useParams();
  const lastView = useRef();
  const highlighted = highlightedProjects(content.projects);
  const selected = content.projects.find((project) => project.id === projectId);
  const feature = highlighted.find((project) => project.id === projectId || project.data?.id === projectId);
  const projects = [...highlighted, ...content.projects.filter((project) => !highlighted.some((item) => item.data?.id === project.id)).map((project) => ({ id: project.id, title: project.title, summary: project.description, data: project }))];
  return <AnimatePresence initial={false} mode="wait">
    <ProjectView key={projectId || "/projects"} projectId={projectId || null} lastView={lastView}>
      {projectId ? (
        <main className="chat-content-view chat-reading-width project-detail"><Link className="chat-back" to="/projects"><FiArrowLeft />All projects</Link><p className="chat-overline">Project details</p><h1 tabIndex={-1}>{feature?.title || selected?.title || 'Project not found'}</h1>{selected ? <><p className="chat-intro">{selected.description}</p><ProjectThumbnail project={{ id: selected.id, title: selected.title, data: selected }} /><p className="chat-overline">{selected.category} {selected.year && ` / ${selected.year}`}</p><h2>What I built</h2><p>{selected.impact}</p>{selected.highlights?.length > 0 && <ul className="chat-detail-list">{selected.highlights.map((highlight) => <li key={highlight}>{highlight}</li>)}</ul>}<SkillTags items={selected.skills || []} />{selected.link && <a className="chat-project-destination" href={resolveLink(selected.link)} target="_blank" rel="noreferrer">{selected.linkLabel || 'Open project'}<FiArrowUpRight /></a>}</> : feature ? <><p className="chat-intro">{feature.summary}</p><ProjectThumbnail project={feature} /><p>Project details are coming soon. This is a placeholder; a case study has not been added yet.</p></> : <p>This project is not available. Browse the projects to find another.</p>}<UtilityLinks /></main>
      ) : <ProjectsIndexPage projects={projects} />}
    </ProjectView>
  </AnimatePresence>;
}

export default function PortfolioContentPage({ section }) {
  if (section === 'education') return <EducationIndexPage />;
  if (section === 'experience') return <main className="chat-content-view experience-content"><ExperienceSection /><div className="chat-reading-width"><UtilityLinks /></div></main>;
  if (section === 'skills' || section === 'contact') return <main className="chat-content-view chat-reading-width">{section === 'skills' ? <SkillsSection detailed /> : <ContactSection />}<UtilityLinks /></main>;
  if (section === 'projects') return <ProjectViews />;
  return <AboutIndex />;
}
