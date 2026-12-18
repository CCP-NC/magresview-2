/**
 * MagresView 2.0
 *
 * A web interface to visualize and interact with computed NMR data in the Magres
 * file format.
 *
 * Author: Simone Sturniolo
 *
 * Copyright 2022 Science and Technology Facilities Council
 * This software is distributed under the terms of the MIT License
 * Please refer to the file LICENSE for the text of the license
 * 
 */

import './themes.css';
import '../controls/controls.css';
import './MagresViewApp.css';
import React, { useEffect, useRef, useState } from 'react';

import { useHotkeys } from './hotkeys/useHotkeys';
import MVHotkeyHelp from './hotkeys/MVHotkeyHelp';

import { chainClasses } from '../utils';
import { useAppInterface, useSelInterface, useDipInterface, useEulerInterface, useJCoupInterface, useMSInterface } from './store';
import { MVReferenceTable } from './sidebars/MVSidebarMS';

import MagresViewHeader from './MagresViewHeader';
import MagresViewScreenshot from './MagresViewScreenshot';
import MVStatusBar from './MVStatusBar';
import MVModeToolbar from './MVModeToolbar';
import MVContextMenu from './MVContextMenu';

import MVSidebarLoad from './sidebars/MVSidebarLoad';
import MVSidebarSelect from './sidebars/MVSidebarSelect';
import MVSidebarMS from './sidebars/MVSidebarMS';
import MVSidebarEFG from './sidebars/MVSidebarEFG';
import MVSidebarDip from './sidebars/MVSidebarDip';
import MVSidebarJCoup from './sidebars/MVSidebarJCoup';
import MVSidebarEuler from './sidebars/MVSidebarEuler';
import MVSidebarPlots from './sidebars/MVSidebarPlots';
import MVSidebarFiles from './sidebars/MVSidebarFiles';

import MVPlot1D from './plot/MVPlot1D';
import { loadAutosavedSession, clearAutosavedSession } from './store/session';
import MVButton from '../controls/MVButton';
import { useRemoteLoader } from './remote/useRemoteLoader';

function MagresViewPage() {

    const [hovered, setHovered] = useState(false);
    const [restoreDoc, setRestoreDoc] = useState(null);
    const { helpOpen, setHelpOpen, refTableOpen, setRefTableOpen, isoModalOpen, setIsoModalOpen } = useHotkeys();

    let appint = useAppInterface();
    let selint = useSelInterface();
    let dipint = useDipInterface();
    let eulint = useEulerInterface();
    let jcint  = useJCoupInterface();
    let msint = useMSInterface();

    const { remoteStatus, clearRemoteStatus } = useRemoteLoader(appint);

    const appRef = useRef(appint);
    const pageRef = useRef(null);

    // Keep interface refs current so effects can safely access latest state
    const selRef = useRef(selint);
    const dipRef = useRef(dipint);
    const eulRef = useRef(eulint);
    const jcRef  = useRef(jcint);
    selRef.current = selint;
    dipRef.current = dipint;
    eulRef.current = eulint;
    jcRef.current  = jcint;

    useEffect(() => {
        // Focus the page container so hotkeys work immediately on load,
        // before the user has clicked anywhere.
        pageRef.current?.focus({ preventScroll: true });

        // Clear any existing canvases before initializing (prevents double canvas in StrictMode)
        const container = document.getElementById('mv-appwindow');
        if (container) {
            while (container.firstChild) {
                container.removeChild(container.firstChild);
            }
        }
        
        appRef.current.initialise('#mv-appwindow');

        // Offer to restore the last autosaved session, if one exists.
        const autosaved = loadAutosavedSession();
        if (autosaved) {
            setRestoreDoc(autosaved);
        }

        return () => {
            console.log('Destroying app');
            if (appRef.current && appRef.current.viewer && typeof appRef.current.viewer.destroy === 'function') {
                appRef.current.viewer.destroy();
            }
        };
    }, []);

    // Centralised click-handler bind/unbind.
    // The active sidebar determines which interface owns mouse clicks:
    //   dip   → dipolar coupling picker  (always bound; isOn auto-enabled on entry)
    //   jcoup → J-coupling picker         (always bound; isOn auto-enabled on entry)
    //   euler → Euler-angle atom picker
    //   any other sidebar → normal atom selection (always enabled)
    // selApp is app_viewer — including it as a dep ensures the effect re-fires
    // once the viewer finishes initialising (app_click_handler becomes non-null),
    // which fixes the "first click does nothing on fresh load" bug.
    const sidebar = appint.sidebar;
    const selApp  = selint.app;
    useEffect(() => {
        const sel = selRef.current;
        const dip = dipRef.current;
        const eul = eulRef.current;
        const jc  = jcRef.current;

        if (sidebar === 'dip') {
            sel.unbind();
            dip.bind();   // isOn was auto-enabled by sidebar setter
            jc.unbind();
            eul.unbind();
        } else if (sidebar === 'jcoup') {
            sel.unbind();
            dip.unbind();
            jc.bind();    // isOn was auto-enabled by sidebar setter
            eul.unbind();
        } else if (sidebar === 'euler') {
            sel.unbind();
            dip.unbind();
            jc.unbind();
            eul.bind();
        } else {
            // All other sidebars: selection always active.
            sel.bind();
            dip.unbind();
            jc.unbind();
            eul.unbind();
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sidebar, selApp]);


    // Handling the dragging events
    function handleDragOver(e) {
        e.preventDefault();
        e.stopPropagation();
    }

    function handleDragEnter(e) {
        e.preventDefault();
        e.stopPropagation();
        setHovered(true);        
    }

    function handleDragLeave(e) {
        e.preventDefault();
        e.stopPropagation();
        setHovered(false);        
    }

    function handleDrop(e) {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            appint.load(e.dataTransfer.files)
            e.dataTransfer.clearData()
        }        
        setHovered(false);
    }

    return (<div ref={pageRef}
                 className={chainClasses('mv-main-page', 'theme-' + appint.themeName, hovered? 'has-drag' : '' )}
                 tabIndex={-1}
                 onDragEnter={handleDragEnter} onDragLeave={handleDragLeave} onDragOver={handleDragOver} onDrop={handleDrop}>
                <MagresViewHeader onHelpOpen={() => setHelpOpen(true)} />
                <MVHotkeyHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
                <MVModeToolbar />
                <MVSidebarLoad show={appint.sidebar === 'load'} />
                <MVSidebarSelect isoModalOpen={isoModalOpen} onIsoModalClose={() => setIsoModalOpen(false)} show={appint.sidebar === 'select'} />
                <MVSidebarMS show={appint.sidebar === 'ms'}
                    refTableOpen={refTableOpen}
                    onRefTableClose={() => setRefTableOpen(false)} />
                <MVSidebarEFG show={appint.sidebar === 'efg'} />
                <MVSidebarDip show={appint.sidebar === 'dip'} />
                <MVSidebarJCoup show={appint.sidebar === 'jcoup'} />
                <MVSidebarEuler show={appint.sidebar === 'euler'} />
                <MVSidebarPlots show={appint.sidebar === 'plots'} />
                <MVSidebarFiles show={appint.sidebar === 'files'} />
                <div id='mv-appwindow' className='mv-background'/>
                <MVStatusBar />
                <MVContextMenu />
                <MagresViewScreenshot />
                <div className='drag-overlay' />
            { restoreDoc && (
                <div className='mv-restore-banner'>
                    <span className='mv-restore-banner-text'>Restore your last session?</span>
                    <MVButton onClick={() => {
                        appint.restoreSession(restoreDoc);
                        clearAutosavedSession();
                        setRestoreDoc(null);
                    }}>Restore</MVButton>
                    <MVButton onClick={() => {
                        clearAutosavedSession();
                        setRestoreDoc(null);
                    }}>Dismiss</MVButton>
                </div>
            )}
            { appint.mergePrompt && (
                <div className={'mv-merge-banner' + (appint.mergePrompt.error ? ' mv-merge-banner-failed' : '')}>
                    { appint.mergePrompt.error ? (
                        <span className='mv-merge-banner-text'>
                            Could not merge <strong>{appint.mergePrompt.modelA}</strong> and <strong>{appint.mergePrompt.modelB}</strong>. {appint.mergePrompt.error} The files are still loaded separately.
                        </span>
                    ) : (
                        <span className='mv-merge-banner-text'>
                            Detected complementary shielding and EFG calculations for <strong>{appint.mergePrompt.mergedName}</strong> ({appint.mergePrompt.modelA} + {appint.mergePrompt.modelB}). Merge into a single model?
                        </span>
                    )}
                    { !appint.mergePrompt.error && (
                        <MVButton onClick={() => appint.mergeModels(appint.mergePrompt.modelA, appint.mergePrompt.modelB, appint.mergePrompt.mergedName)}>
                            Merge into '{appint.mergePrompt.mergedName}'
                        </MVButton>
                    )}
                    <MVButton onClick={() => appint.dismissMergePrompt()}>
                        { appint.mergePrompt.error ? 'Dismiss' : 'Keep separate' }
                    </MVButton>
                </div>
            )}
            { remoteStatus && (
                <div className={'mv-remote-banner mv-remote-banner-' + remoteStatus.status}>
                    <span className='mv-remote-banner-text'>{remoteStatus.message}</span>
                    { remoteStatus.status !== 'loading' && (
                        <MVButton onClick={clearRemoteStatus}>Dismiss</MVButton>
                    )}
                </div>
            )}
            { /* Modals */ }
                <MVPlot1D />
                <MVReferenceTable display={msint.showRefTable} close={() => { msint.showRefTable = false; }} />
            </div>);
}

function MagresViewApp() {

    return (
        <div className='mv-main-app'>
            <MagresViewPage />
        </div>
    );
}

export default MagresViewApp;